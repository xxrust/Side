//! Local loopback HTTP JSON-RPC bridge connecting Ghostty CLI agents
//! (`codex` / `agy` / `claude` / `agentcv-cli`) via `agentcv-mcp.mjs`
//! to the live AgentCV v2 Session Command Dispatcher.
//!
//! Zero extra Cargo dependencies: uses `std::net::TcpListener` on `127.0.0.1:0`
//! with a per-session random Bearer token and 15-minute ceiling so long CV runs
//! and human approvals never hit the old 120s relay cutoff.

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, State};

const BRIDGE_TIMEOUT_SECS: u64 = 900;
const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;

struct RunningBridge {
    port: u16,
    token: String,
    mcp_script: PathBuf,
    cli_script: PathBuf,
}

#[derive(Default)]
pub struct SessionBridgeState {
    running: Mutex<Option<RunningBridge>>,
    pending: Arc<Mutex<HashMap<String, mpsc::Sender<Value>>>>,
}

fn generate_token() -> String {
    let mut bytes = [0u8; 24];
    #[cfg(unix)]
    {
        if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
            let _ = f.read_exact(&mut bytes);
        }
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut hex = String::with_capacity(64);
    for (i, b) in bytes.iter().enumerate() {
        let mixed = b ^ ((nanos >> ((i % 16) * 4)) as u8);
        hex.push_str(&format!("{mixed:02x}"));
    }
    hex
}

pub(crate) fn resolve_script(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("找不到 desktop 目录")?
        .join("scripts")
        .join(name);
    if let Ok(resources) = app.path().resource_dir() {
        let bundled = resources.join("bridge").join(name);
        if bundled.is_file() {
            return Ok(bundled);
        }
    }
    if dev.is_file() {
        return Ok(dev);
    }
    Err(format!("找不到桥接脚本：{name}"))
}

fn write_http_response(stream: &mut TcpStream, status: &str, body: &Value) {
    let payload = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        payload.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(&payload);
    let _ = stream.flush();
}

fn handle_client(
    mut stream: TcpStream,
    token: &str,
    app: &tauri::AppHandle,
    pending: &Arc<Mutex<HashMap<String, mpsc::Sender<Value>>>>,
    seq: &Arc<AtomicU64>,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));

    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return;
    }
    let parts: Vec<&str> = request_line.trim().split_whitespace().collect();
    if parts.len() < 2 {
        write_http_response(&mut stream, "400 Bad Request", &json!({"error": "invalid request"}));
        return;
    }
    let method = parts[0];
    let path = parts[1];

    let mut content_length: usize = 0;
    let mut auth_header = String::new();
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let trimmed = line.trim_end_matches(['\r', '\n']);
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    let key = k.trim().to_ascii_lowercase();
                    let val = v.trim();
                    if key == "content-length" {
                        content_length = val.parse().unwrap_or(0);
                    } else if key == "authorization" {
                        auth_header = val.to_string();
                    }
                }
            }
        }
    }

    let expected = format!("Bearer {token}");
    let auth_ok = auth_header.len() == expected.len()
        && auth_header
            .as_bytes()
            .iter()
            .zip(expected.as_bytes().iter())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0;
    if !auth_ok {
        write_http_response(&mut stream, "403 Forbidden", &json!({"error": "unauthorized"}));
        return;
    }

    if method == "GET" && path == "/health" {
        write_http_response(&mut stream, "200 OK", &json!({"ok": true}));
        return;
    }

    let (scope, endpoint) = path.trim_start_matches('/').split_once('/').unwrap_or(("", ""));
    if method != "POST" || scope.len() != 36 || !matches!(endpoint, "mcp" | "command") {
        write_http_response(&mut stream, "404 Not Found", &json!({"error": "not found"}));
        return;
    }
    if content_length > MAX_BODY_BYTES {
        write_http_response(&mut stream, "413 Payload Too Large", &json!({"error": "payload too large"}));
        return;
    }

    let mut body_buf = vec![0u8; content_length];
    if content_length > 0 && reader.read_exact(&mut body_buf).is_err() {
        write_http_response(&mut stream, "400 Bad Request", &json!({"error": "truncated body"}));
        return;
    }

    let payload: Value = match serde_json::from_slice(&body_buf) {
        Ok(v) => v,
        Err(e) => {
            write_http_response(&mut stream, "400 Bad Request", &json!({"error": format!("invalid json: {e}")}));
            return;
        }
    };

    let req_id = format!("bridge-{}", seq.fetch_add(1, Ordering::Relaxed) + 1);
    let (tx, rx) = mpsc::channel::<Value>();
    {
        if let Ok(mut map) = pending.lock() {
            map.insert(req_id.clone(), tx);
        }
    }

    let emit_result = app.emit(
        "agentcv-bridge-request",
        json!({
            "requestId": req_id,
            "scope": scope,
            "channel": if endpoint == "mcp" { "mcp" } else { "cli" },
            "payload": payload,
        }),
    );
    if emit_result.is_err() {
        if let Ok(mut map) = pending.lock() {
            map.remove(&req_id);
        }
        write_http_response(&mut stream, "503 Service Unavailable", &json!({"error": "frontend session unavailable"}));
        return;
    }

    match rx.recv_timeout(Duration::from_secs(BRIDGE_TIMEOUT_SECS)) {
        Ok(reply) => {
            write_http_response(&mut stream, "200 OK", &reply);
        }
        Err(_) => {
            if let Ok(mut map) = pending.lock() {
                map.remove(&req_id);
            }
            write_http_response(
                &mut stream,
                "504 Gateway Timeout",
                &json!({"error": "AgentCV 会话处理超时"}),
            );
        }
    }
}

#[tauri::command]
pub fn session_bridge_start(
    app: tauri::AppHandle,
    state: State<SessionBridgeState>,
) -> Result<Value, String> {
    let mut lock = state.running.lock().map_err(|_| "会话桥接锁失败")?;
    if let Some(existing) = lock.as_ref() {
        return Ok(json!({
            "url": format!("http://127.0.0.1:{}", existing.port),
            "token": existing.token,
            "mcpScript": existing.mcp_script.to_string_lossy(),
            "cliScript": existing.cli_script.to_string_lossy(),
        }));
    }

    let mcp_script = resolve_script(&app, "agentcv-mcp.mjs")?;
    let cli_script = resolve_script(&app, "agentcv-cli.mjs")?;
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("无法绑定本地 Session Bridge 端口：{e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("无法获取监听端口：{e}"))?
        .port();
    let token = generate_token();

    let thread_token = token.clone();
    let thread_app = app.clone();
    let thread_pending = state.pending.clone();
    let thread_seq = Arc::new(AtomicU64::new(0));

    std::thread::spawn(move || {
        for incoming in listener.incoming() {
            let Ok(stream) = incoming else { continue };
            let t_token = thread_token.clone();
            let t_app = thread_app.clone();
            let t_pending = thread_pending.clone();
            let t_seq = thread_seq.clone();
            std::thread::spawn(move || {
                handle_client(stream, &t_token, &t_app, &t_pending, &t_seq);
            });
        }
    });

    *lock = Some(RunningBridge {
        port,
        token: token.clone(),
        mcp_script: mcp_script.clone(),
        cli_script: cli_script.clone(),
    });

    Ok(json!({
        "url": format!("http://127.0.0.1:{port}"),
        "token": token,
        "mcpScript": mcp_script.to_string_lossy(),
        "cliScript": cli_script.to_string_lossy(),
    }))
}

#[tauri::command]
pub fn session_bridge_respond(
    state: State<SessionBridgeState>,
    request_id: String,
    result: Value,
) -> Result<(), String> {
    let sender = {
        let mut map = state.pending.lock().map_err(|_| "会话响应表锁定失败")?;
        map.remove(&request_id)
    };
    if let Some(tx) = sender {
        let _ = tx.send(result);
    }
    Ok(())
}
