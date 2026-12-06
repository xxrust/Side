//! Native POSIX PTY host for the embedded Ghostty (`ghostty-web` WASM VT) pane
//! and external `/Applications/Ghostty.app` handoff. Zero extra Cargo crates:
//! uses `libc::openpty` + `TIOCSWINSZ` directly on Unix/macOS.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
};
use tauri::{Emitter, Manager, State};

#[cfg(unix)]
use std::{
    os::fd::{FromRawFd, RawFd},
    os::unix::process::CommandExt,
    process::{Child, Stdio},
    sync::Arc,
};

#[cfg(unix)]
struct PtyEntry {
    master_fd: RawFd,
    writer: Arc<Mutex<std::fs::File>>,
    child: Child,
}

#[cfg(unix)]
impl Drop for PtyEntry {
    fn drop(&mut self) {
        unsafe {
            let pid = self.child.id() as libc::pid_t;
            if pid > 0 {
                let _ = libc::kill(-pid, libc::SIGHUP);
                let _ = libc::kill(pid, libc::SIGTERM);
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct GhosttyPtyRegistry {
    #[cfg(unix)]
    sessions: Mutex<HashMap<String, PtyEntry>>,
    #[cfg(not(unix))]
    sessions: Mutex<HashMap<String, ()>>,
}

impl GhosttyPtyRegistry {
    pub fn kill_all(&self) {
        if let Ok(mut map) = self.sessions.lock() {
            map.clear();
        }
    }
}

fn find_executable(name: &str) -> Option<PathBuf> {
    let home = std::env::var("HOME").unwrap_or_default();
    let mut candidates = vec![
        PathBuf::from(&home).join(".local/bin").join(name),
        PathBuf::from(&home).join(".nix-profile/bin").join(name),
        PathBuf::from("/opt/homebrew/bin").join(name),
        PathBuf::from("/usr/local/bin").join(name),
        PathBuf::from("/usr/bin").join(name),
        PathBuf::from("/bin").join(name),
    ];
    if let Some(path_env) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path_env).map(|dir| dir.join(name)));
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn augmented_path(extra_dir: Option<&Path>) -> String {
    let home = std::env::var("HOME").unwrap_or_default();
    let mut parts: Vec<PathBuf> = Vec::new();
    if let Some(dir) = extra_dir {
        parts.push(dir.to_path_buf());
    }
    parts.push(PathBuf::from(&home).join(".local/bin"));
    parts.push(PathBuf::from("/opt/homebrew/bin"));
    parts.push(PathBuf::from("/usr/local/bin"));
    parts.push(PathBuf::from("/usr/bin"));
    parts.push(PathBuf::from("/bin"));
    if let Some(existing) = std::env::var_os("PATH") {
        for p in std::env::split_paths(&existing) {
            if !parts.contains(&p) {
                parts.push(p);
            }
        }
    }
    let nix_bin = PathBuf::from(&home).join(".nix-profile/bin");
    if !parts.contains(&nix_bin) {
        parts.push(nix_bin);
    }
    std::env::join_paths(parts)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|_| std::env::var("PATH").unwrap_or_default())
}

fn pty_workdir(cwd: Option<&str>) -> Result<PathBuf, String> {
    if let Some(cwd) = cwd.filter(|cwd| !cwd.is_empty()) {
        if let Ok(resolved) = Path::new(cwd).canonicalize() {
            let dir = if resolved.is_dir() {
                Some(resolved)
            } else {
                resolved.parent().map(Path::to_path_buf)
            };
            if let Some(dir) = dir.filter(|d| d.is_dir() && d.parent().is_some()) {
                return Ok(dir);
            }
        }
        return Err(format!("终端工作目录不可用：{cwd}"));
    }

    // Finder launches the app from /. home_dir also resolves the account home
    // on macOS when HOME is absent.
    std::env::home_dir()
        .filter(|dir| dir.is_absolute())
        .and_then(|dir| dir.canonicalize().ok())
        .filter(|dir| dir.is_dir() && dir.parent().is_some())
        .ok_or_else(|| "无法确定终端的用户主目录".into())
}

const MAX_COMPANION_BYTES: usize = 8 * 1024 * 1024;
static COMPANION_IO: Mutex<()> = Mutex::new(());
static COMPANION_TEMP_ID: AtomicUsize = AtomicUsize::new(0);

fn companion_state_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("v2-companion-state.json"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn v2_read_companion_state(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let _guard = COMPANION_IO.lock().map_err(|error| error.to_string())?;
    let file = match fs::File::open(companion_state_path(&app)?) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let mut bytes = Vec::new();
    file.take((MAX_COMPANION_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_COMPANION_BYTES {
        return Err("AgentCV v2 恢复资料超过 8 MiB".into());
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn v2_write_companion_state(app: tauri::AppHandle, content: String) -> Result<(), String> {
    if content.len() > MAX_COMPANION_BYTES {
        return Err("AgentCV v2 恢复资料超过 8 MiB".into());
    }
    let _guard = COMPANION_IO.lock().map_err(|error| error.to_string())?;
    let path = companion_state_path(&app)?;
    let dir = path.parent().ok_or("AgentCV v2 恢复资料目录无效")?;
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let temp = dir.join(format!(
        ".v2-companion-{}-{}.tmp",
        std::process::id(),
        COMPANION_TEMP_ID.fetch_add(1, Ordering::Relaxed),
    ));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp).map_err(|error| error.to_string())?;
    let written = file
        .write_all(content.as_bytes())
        .and_then(|()| file.sync_all());
    drop(file);
    let result = written.and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|error| error.to_string())
}

fn is_session_uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, byte)| match i {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

#[tauri::command]
pub fn project_agent_workspace(app: tauri::AppHandle, workspace_id: String) -> Result<String, String> {
    if !is_session_uuid(&workspace_id) { return Err("无效的项目工作区 ID".into()); }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?
        .join("workspaces").join(workspace_id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.canonicalize().map_err(|e| e.to_string())?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn ghostty_write_agent_mcp(
    app: tauri::AppHandle,
    cwd: String,
    profile: String,
    node: String,
    mcp_script: String,
    bridge_url: String,
    bridge_token: String,
    cli_script: Option<String>,
    project_path: Option<String>,
) -> Result<Option<String>, String> {
    if !matches!(profile.as_str(), "agy" | "claude") {
        return Ok(None);
    }
    let workspaces_root = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("workspaces");
    fs::create_dir_all(&workspaces_root).map_err(|e| e.to_string())?;
    let canonical_root = workspaces_root.canonicalize().map_err(|e| e.to_string())?;
    let canonical_cwd = Path::new(&cwd)
        .canonicalize()
        .map_err(|_| "Agent 工作目录不存在".to_string())?;
    if !canonical_cwd.starts_with(&canonical_root) || canonical_cwd == canonical_root {
        return Err("只允许在项目受管工作区内写入 MCP 配置".into());
    }

    if profile == "agy" {
        // Remove legacy workspace plugin MCP config so agy does not mount a delayed duplicate
        // `agentcv_agentcv` server on Turn 2 (agy's plugin MCP loader is lazy and misses Turn 1).
        let legacy_plugin_dir = canonical_cwd.join(".agents").join("plugins").join("agentcv");
        let _ = fs::remove_file(legacy_plugin_dir.join("mcp_config.json"));
        let _ = fs::remove_file(legacy_plugin_dir.join("plugin.json"));
        let _ = fs::remove_dir(&legacy_plugin_dir);
        if let Some(plugins_dir) = legacy_plugin_dir.parent() {
            let _ = fs::remove_dir(plugins_dir);
        }

        // Register `agentcv` in ~/.gemini/config/mcp_config.json so agy connects eagerly at startup
        // before Turn 1. No bridge credentials are persisted here: agy inherits AGENTCV_BRIDGE_URL
        // and AGENTCV_BRIDGE_TOKEN dynamically from each AgentCV PTY session, and agentcv-mcp.mjs
        // exposes zero tools when launched outside AgentCV.
        let home = std::env::var_os("HOME").ok_or("无法解析用户主目录 HOME")?;
        let config_dir = PathBuf::from(home).join(".gemini").join("config");
        fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
        let config_path = config_dir.join("mcp_config.json");

        let mut root: serde_json::Map<String, Value> = match fs::read_to_string(&config_path) {
            Ok(raw) if raw.trim().is_empty() => serde_json::Map::new(),
            Ok(raw) => match serde_json::from_str::<Value>(&raw) {
                Ok(Value::Object(map)) => map,
                Ok(_) => return Err("~/.gemini/config/mcp_config.json 顶层必须是 JSON 对象".into()),
                Err(e) => return Err(format!("~/.gemini/config/mcp_config.json 解析失败：{e}")),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::Map::new(),
            Err(e) => return Err(e.to_string()),
        };

        let entry = serde_json::json!({
            "command": node,
            "args": [mcp_script]
        });
        let servers_val = root
            .entry("mcpServers".to_string())
            .or_insert_with(|| Value::Object(serde_json::Map::new()));
        let servers = servers_val
            .as_object_mut()
            .ok_or("~/.gemini/config/mcp_config.json 的 mcpServers 必须是对象")?;
        if servers.get("agentcv") != Some(&entry) {
            servers.insert("agentcv".to_string(), entry);
            let bytes = serde_json::to_vec_pretty(&Value::Object(root)).map_err(|e| e.to_string())?;
            crate::workspace::atomic_write(&config_path, &bytes)?;
        }
        return Ok(Some(config_path.to_string_lossy().into_owned()));
    }

    let mut env_map = serde_json::Map::new();
    env_map.insert("AGENTCV_BRIDGE_URL".into(), Value::String(bridge_url));
    env_map.insert("AGENTCV_BRIDGE_TOKEN".into(), Value::String(bridge_token));
    if let Some(cli) = cli_script.filter(|s| !s.is_empty()) {
        env_map.insert("AGENTCV_CLI_SCRIPT".into(), Value::String(cli));
    }
    if let Some(path) = project_path.filter(|s| !s.is_empty()) {
        env_map.insert("AGENTCV_PROJECT_PATH".into(), Value::String(path));
    }

    let mcp_config = serde_json::json!({
        "mcpServers": {
            "agentcv": {
                "command": node,
                "args": [mcp_script],
                "env": env_map
            }
        }
    });
    let mcp_bytes = serde_json::to_vec_pretty(&mcp_config).map_err(|e| e.to_string())?;

    let agents_dir = canonical_cwd.join(".agents");
    fs::create_dir_all(&agents_dir).map_err(|e| e.to_string())?;
    let claude_path = agents_dir.join("claude-mcp.json");
    crate::workspace::atomic_write(&claude_path, &mcp_bytes)?;
    Ok(Some(claude_path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn ghostty_latest_codex_session(app: tauri::AppHandle, cwd: String, legacy_cwd: Option<String>,
    since: Option<u64>) -> Result<Option<String>, String> {
    let script = crate::session_bridge::resolve_script(&app, "project-codex-session.mjs")?;
    tauri::async_runtime::spawn_blocking(move || {
        let node = find_executable("node").ok_or("缺少 Node.js")?;
        let codex = find_executable("codex").ok_or("缺少 Codex")?;
        let cwd = Path::new(&cwd).canonicalize().map_err(|e| e.to_string())?;
        // A standalone JSON file can share a parent with many other projects.
        // Only a dedicated project package can own a legacy cwd.
        let legacy = legacy_cwd.map(PathBuf::from)
            .filter(|p| p.is_dir() && p.join("manifest.agentcv.json").is_file())
            .and_then(|p| p.canonicalize().ok()).unwrap_or_default();
        let out = Command::new(node).arg(script).arg(codex).arg(cwd).arg(legacy)
            .arg(since.unwrap_or(0).to_string()).output().map_err(|e| e.to_string())?;
        if !out.status.success() { return Err("无法查询 Codex 项目会话索引".into()); }
        serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ghostty_detect_clis() -> Value {
    let shell = std::env::var("SHELL")
        .ok()
        .filter(|s| Path::new(s).is_file())
        .or_else(|| find_executable("zsh").map(|p| p.to_string_lossy().into_owned()))
        .unwrap_or_else(|| "/bin/zsh".to_string());
    let ghostty_app = Path::new("/Applications/Ghostty.app").exists();
    json!({
        "codex": find_executable("codex").map(|p| p.to_string_lossy().into_owned()),
        "agy": find_executable("agy").map(|p| p.to_string_lossy().into_owned()),
        "claude": find_executable("claude").map(|p| p.to_string_lossy().into_owned()),
        "node": find_executable("node").map(|p| p.to_string_lossy().into_owned()),
        "ghostty": find_executable("ghostty").map(|p| p.to_string_lossy().into_owned()),
        "ghosttyApp": ghostty_app,
        "shell": shell,
    })
}

#[cfg(unix)]
#[tauri::command]
pub fn ghostty_pty_spawn(
    app: tauri::AppHandle,
    state: State<GhosttyPtyRegistry>,
    session_id: String,
    command: String,
    args: Vec<String>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    env: Option<HashMap<String, String>>,
) -> Result<Value, String> {
    if session_id.trim().is_empty() || session_id.len() > 128 {
        return Err("无效的终端会话 ID".into());
    }
    let resolved_cmd = if Path::new(&command).is_file() {
        PathBuf::from(&command)
    } else {
        find_executable(&command).ok_or_else(|| format!("找不到可执行程序：{command}"))?
    };

    let workdir = pty_workdir(cwd.as_deref())?;

    let cols = cols.clamp(20, 400);
    let rows = rows.clamp(6, 200);

    let mut master_fd: RawFd = -1;
    let mut slave_fd: RawFd = -1;
    let mut ws = libc::winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };

    let opened = unsafe {
        libc::openpty(
            &mut master_fd,
            &mut slave_fd,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut ws,
        )
    };
    if opened != 0 || master_fd < 0 || slave_fd < 0 {
        return Err("创建 POSIX PTY 失败".into());
    }

    unsafe {
        let flags = libc::fcntl(master_fd, libc::F_GETFD);
        if flags >= 0 {
            let _ = libc::fcntl(master_fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
        }
    }

    let slave_in = unsafe { libc::dup(slave_fd) };
    let slave_out = unsafe { libc::dup(slave_fd) };
    let slave_err = unsafe { libc::dup(slave_fd) };
    if slave_in < 0 || slave_out < 0 || slave_err < 0 {
        unsafe {
            if slave_in >= 0 { libc::close(slave_in); }
            if slave_out >= 0 { libc::close(slave_out); }
            if slave_err >= 0 { libc::close(slave_err); }
            libc::close(slave_fd);
            libc::close(master_fd);
        }
        return Err("复制 PTY 通道失败".into());
    }

    let mut cmd = Command::new(&resolved_cmd);
    cmd.args(&args)
        .current_dir(&workdir)
        .env("TERM", "xterm-256color")
        .env("COLORTERM", "truecolor")
        .env("TERM_PROGRAM", "ghostty")
        .env("LANG", std::env::var("LANG").unwrap_or_else(|_| "en_US.UTF-8".into()))
        .env("PATH", augmented_path(None));

    if let Some(extra) = env {
        for (k, v) in extra {
            cmd.env(k, v);
        }
    }

    unsafe {
        cmd.stdin(Stdio::from_raw_fd(slave_in))
            .stdout(Stdio::from_raw_fd(slave_out))
            .stderr(Stdio::from_raw_fd(slave_err));

        let ctty_fd = slave_fd;
        cmd.pre_exec(move || {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            #[cfg(any(target_os = "macos", target_os = "freebsd", target_os = "openbsd", target_os = "netbsd"))]
            {
                let _ = libc::ioctl(ctty_fd, libc::TIOCSCTTY as libc::c_ulong, 0);
            }
            #[cfg(target_os = "linux")]
            {
                let _ = libc::ioctl(ctty_fd, libc::TIOCSCTTY, 0);
            }
            libc::close(ctty_fd);
            Ok(())
        });
    }

    let child = match cmd.spawn() {
        Ok(child) => {
            unsafe { libc::close(slave_fd); }
            child
        }
        Err(error) => {
            unsafe {
                libc::close(slave_fd);
                libc::close(master_fd);
            }
            return Err(format!("启动终端进程失败：{error}"));
        }
    };

    let pid = child.id();
    let writer_file = unsafe { std::fs::File::from_raw_fd(master_fd) };
    let reader_file = writer_file.try_clone();
    let entry = PtyEntry {
        master_fd,
        writer: Arc::new(Mutex::new(writer_file)),
        child,
    };
    let mut reader_file = reader_file.map_err(|err| format!("无法建立 PTY 读取通道：{err}"))?;
    {
        let mut lock = state.sessions.lock().map_err(|_| "PTY 注册表锁定失败")?;
        lock.insert(session_id.clone(), entry);
    }

    // Register the writer before the first output can trigger a terminal reply.
    let sid = session_id.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader_file.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let b64 = STANDARD.encode(&buf[..n]);
                    let _ = app.emit("ghostty-pty-data", json!({"sessionId": sid, "data": b64}));
                }
                Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        let _ = app.emit("ghostty-pty-exit", json!({"sessionId": sid}));
    });

    Ok(json!({
        "sessionId": session_id,
        "pid": pid,
        "command": resolved_cmd.to_string_lossy(),
        "cwd": workdir.to_string_lossy(),
        "cols": cols,
        "rows": rows,
    }))
}

#[cfg(not(unix))]
#[tauri::command]
pub fn ghostty_pty_spawn(
    _app: tauri::AppHandle,
    _state: State<GhosttyPtyRegistry>,
    _session_id: String,
    _command: String,
    _args: Vec<String>,
    _cwd: Option<String>,
    _cols: u16,
    _rows: u16,
    _env: Option<HashMap<String, String>>,
) -> Result<Value, String> {
    Err("当前平台暂未启用 POSIX PTY".into())
}

#[cfg(unix)]
#[tauri::command]
pub fn ghostty_pty_write(
    state: State<GhosttyPtyRegistry>,
    session_id: String,
    data_base64: String,
) -> Result<(), String> {
    let bytes = STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|_| "终端输入编码无效")?;
    let writer = {
        let lock = state.sessions.lock().map_err(|_| "PTY 注册表锁定失败")?;
        lock.get(&session_id)
            .ok_or("终端会话未运行")?
            .writer
            .clone()
    };
    let mut file = writer.lock().map_err(|_| "PTY 写入锁失败")?;
    file.write_all(&bytes).map_err(|e| format!("PTY 写入失败：{e}"))?;
    file.flush().map_err(|e| format!("PTY 刷新失败：{e}"))
}

#[cfg(not(unix))]
#[tauri::command]
pub fn ghostty_pty_write(
    _state: State<GhosttyPtyRegistry>,
    _session_id: String,
    _data_base64: String,
) -> Result<(), String> {
    Err("当前平台暂未启用 POSIX PTY".into())
}

#[cfg(unix)]
#[tauri::command]
pub fn ghostty_pty_resize(
    state: State<GhosttyPtyRegistry>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let lock = state.sessions.lock().map_err(|_| "PTY 注册表锁定失败")?;
    let Some(entry) = lock.get(&session_id) else {
        return Ok(());
    };
    let ws = libc::winsize {
        ws_row: rows.clamp(6, 200),
        ws_col: cols.clamp(20, 400),
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    unsafe {
        let _ = libc::ioctl(entry.master_fd, libc::TIOCSWINSZ, &ws);
    }
    Ok(())
}

#[cfg(not(unix))]
#[tauri::command]
pub fn ghostty_pty_resize(
    _state: State<GhosttyPtyRegistry>,
    _session_id: String,
    _cols: u16,
    _rows: u16,
) -> Result<(), String> {
    Ok(())
}

#[cfg(unix)]
#[tauri::command]
pub fn ghostty_pty_kill(
    state: State<GhosttyPtyRegistry>,
    session_id: String,
) -> Result<(), String> {
    let mut lock = state.sessions.lock().map_err(|_| "PTY 注册表锁定失败")?;
    lock.remove(&session_id);
    Ok(())
}

#[cfg(not(unix))]
#[tauri::command]
pub fn ghostty_pty_kill(
    _state: State<GhosttyPtyRegistry>,
    _session_id: String,
) -> Result<(), String> {
    Ok(())
}

fn percent_decode(value: &str) -> Result<String, String> {
    let mut input = value.bytes();
    let mut decoded = Vec::with_capacity(value.len());
    while let Some(byte) = input.next() {
        if byte == b'%' {
            let hex = |byte: Option<u8>| byte.and_then(|b| char::from(b).to_digit(16));
            let high = hex(input.next()).ok_or("文件 URI 的百分号编码无效")?;
            let low = hex(input.next()).ok_or("文件 URI 的百分号编码无效")?;
            decoded.push((high * 16 + low) as u8);
        } else {
            decoded.push(byte);
        }
    }
    String::from_utf8(decoded).map_err(|_| "文件 URI 不是有效的 UTF-8".into())
}

fn local_target_path(target: &str) -> Result<PathBuf, String> {
    if !target
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("file://"))
    {
        return Ok(PathBuf::from(target));
    }
    let mut path = &target[7..];
    if path
        .get(..9)
        .is_some_and(|host| host.eq_ignore_ascii_case("localhost"))
        && path.as_bytes().get(9) == Some(&b'/')
    {
        path = &path[9..];
    }
    if !path.starts_with('/') {
        return Err("仅支持本机文件 URI".into());
    }
    let path = percent_decode(path)?;
    if path.starts_with("//") || path.starts_with("/\\") {
        return Err("仅支持本机文件 URI".into());
    }
    #[cfg(windows)]
    let path = match path.as_bytes() {
        [b'/', drive, b':', b'/', ..] if drive.is_ascii_alphabetic() => &path[1..],
        _ => path.as_str(),
    };
    Ok(PathBuf::from(path))
}

#[tauri::command]
pub fn ghostty_read_preview_image(path: String) -> Result<Value, String> {
    const MAX_BYTES: u64 = 32 * 1024 * 1024;
    let path = local_target_path(&path)?;
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default();
    let mime = match extension.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "bmp" => "image/bmp",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "tif" | "tiff" => "image/tiff",
        _ => return Err("不支持此图像扩展名".into()),
    };
    let validate = |metadata: std::fs::Metadata| {
        if !metadata.is_file() {
            return Err("预览目标必须是普通文件".to_string());
        }
        if metadata.len() > MAX_BYTES {
            return Err("预览图像超过 32 MiB".to_string());
        }
        Ok(())
    };
    validate(path.metadata().map_err(|e| format!("无法读取图像：{e}"))?)?;
    let file = std::fs::File::open(&path).map_err(|e| format!("无法打开图像：{e}"))?;
    validate(file.metadata().map_err(|e| format!("无法读取图像：{e}"))?)?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("无法读取图像：{e}"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("预览图像超过 32 MiB".into());
    }
    let b64 = STANDARD.encode(bytes);
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    Ok(json!({
        "path": path.to_string_lossy(),
        "name": name,
        "mime": mime,
        "dataURL": format!("data:{mime};base64,{b64}")
    }))
}

#[tauri::command]
pub fn ghostty_open_target(target: String) -> Result<(), String> {
    if target.is_empty() || target.chars().any(char::is_control) {
        return Err("无效的链接目标".into());
    }
    let web = target.split_once("://").is_some_and(|(scheme, _)| {
        scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https")
    });
    let resolved = if web {
        PathBuf::from(target)
    } else {
        let path = local_target_path(&target)?;
        if !path.exists() {
            return Err("链接目标不存在".into());
        }
        // Absolute paths cannot be interpreted as launcher options.
        std::path::absolute(path).map_err(|e| format!("无法解析链接目标：{e}"))?
    };
    #[cfg(target_os = "macos")]
    let child = Command::new("open").arg(&resolved).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let child = Command::new("xdg-open").arg(&resolved).spawn();
    #[cfg(windows)]
    let child = {
        use std::os::windows::process::CommandExt;
        // Delayed expansion keeps the target out of cmd.exe's command syntax.
        Command::new("cmd.exe")
            .args(["/D", "/V:ON", "/C"])
            .raw_arg(r#"start "" "!AGENTCV_OPEN_TARGET!""#)
            .env("AGENTCV_OPEN_TARGET", &resolved)
            .spawn()
    };
    let mut child = child.map_err(|e| format!("无法打开链接：{e}"))?;
    #[cfg(any(target_os = "macos", windows))]
    {
        let status = child.wait().map_err(|e| format!("无法打开链接：{e}"))?;
        if !status.success() {
            return Err(format!("无法打开链接：{status}"));
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
pub fn ghostty_open_external(
    cwd: Option<String>,
    command_line: Option<String>,
    env: Option<HashMap<String, String>>,
) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        if !Path::new("/Applications/Ghostty.app").exists() {
            return Err("未在 /Applications/Ghostty.app 检测到 Ghostty".into());
        }
        let workdir = pty_workdir(cwd.as_deref())?;

        let script_path = std::env::temp_dir().join(format!(
            "agentcv-ghostty-{}.sh",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        let quoted_workdir = workdir.to_string_lossy().replace('\'', "'\\''");
        let mut lines = vec!["#!/bin/zsh".to_string(), format!("cd -- '{quoted_workdir}' || exit 1")];
        let mut env = env.unwrap_or_default();
        if let Ok(codex_home) = std::env::var("CODEX_HOME") {
            env.entry("CODEX_HOME".into()).or_insert(codex_home);
        }
        for (k, v) in env {
            if k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                let escaped = v.replace('\'', "'\\''");
                lines.push(format!("export {k}='{escaped}'"));
            }
        }
        let target_cmd = command_line
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "exec zsh -l".to_string());
        lines.push(target_cmd);
        std::fs::write(&script_path, lines.join("\n") + "\n")
            .map_err(|e| format!("无法写入 Ghostty 启动脚本：{e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o700));
        }

        let status = Command::new("open")
            .args([
                "-na",
                "Ghostty.app",
                "--args",
                &format!("--working-directory={}", workdir.to_string_lossy()),
                "-e",
                &script_path.to_string_lossy(),
            ])
            .status()
            .map_err(|e| format!("启动 Ghostty.app 失败：{e}"))?;
        if !status.success() {
            return Err("Ghostty.app 启动返回非零状态".into());
        }
        Ok(json!({"launched": true, "cwd": workdir.to_string_lossy()}))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (cwd, command_line, env);
        Err("外部 Ghostty.app 唤起仅支持 macOS".into())
    }
}
