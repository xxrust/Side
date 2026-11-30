//! Native POSIX PTY host for the embedded Ghostty (`ghostty-web` WASM VT) pane
//! and external `/Applications/Ghostty.app` handoff. Zero extra Cargo crates:
//! uses `libc::openpty` + `TIOCSWINSZ` directly on Unix/macOS.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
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
    parts.push(PathBuf::from(&home).join(".nix-profile/bin"));
    parts.push(PathBuf::from("/opt/homebrew/bin"));
    parts.push(PathBuf::from("/usr/local/bin"));
    if let Some(existing) = std::env::var_os("PATH") {
        for p in std::env::split_paths(&existing) {
            if !parts.contains(&p) {
                parts.push(p);
            }
        }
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

fn latest_codex_session(
    root: PathBuf,
    target: Option<PathBuf>,
    preferred: Option<String>,
    hint: Option<String>,
) -> Result<Option<String>, String> {
    let mut pending = vec![root.clone()];
    let mut files = Vec::new();
    while let Some(dir) = pending.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) if dir == root => return Err(error.to_string()),
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                pending.push(path);
            } else if kind.is_file() && path.extension().is_some_and(|ext| ext == "jsonl") {
                if let Ok(mtime) = entry.metadata().and_then(|metadata| metadata.modified()) {
                    files.push((mtime, path));
                }
            }
        }
    }
    files.sort_unstable_by(|a, b| b.cmp(a));

    const MIGRATION_SCAN_BYTES: u64 = 512 * 1024;
    let migration_cwd = std::env::home_dir().and_then(|dir| dir.canonicalize().ok());
    let hint = hint.map(|hint| hint.trim().to_ascii_lowercase());
    let hint = hint.as_deref().filter(|hint| !hint.is_empty());
    let (mut cwd_match, mut migration_match) = (None, None);
    for (_, path) in files.into_iter().take(50) {
        let Ok(file) = fs::File::open(&path) else {
            continue;
        };
        let mut first_line = String::new();
        if BufReader::new(file).read_line(&mut first_line).is_err() {
            continue;
        }
        let Ok(meta) = serde_json::from_str::<Value>(&first_line) else {
            continue;
        };
        let payload = &meta["payload"];
        if meta["type"] != "session_meta"
            || payload["source"] != "cli"
            || payload["originator"] != "codex-tui"
        {
            continue;
        }
        let Some(id) = payload["id"].as_str().filter(|id| is_session_uuid(id)) else {
            continue;
        };
        if preferred.as_deref() == Some(id) {
            return Ok(Some(id.to_owned()));
        }
        let cwd = payload["cwd"]
            .as_str()
            .and_then(|cwd| Path::new(cwd).canonicalize().ok());
        if cwd_match.is_none() && target.is_some() && cwd == target {
            cwd_match = Some(id.to_owned());
        } else if cwd_match.is_none()
            && migration_match.is_none()
            && migration_cwd.is_some()
            && cwd == migration_cwd
        {
            let mut bytes = Vec::new();
            if fs::File::open(&path)
                .and_then(|file| file.take(MIGRATION_SCAN_BYTES).read_to_end(&mut bytes))
                .is_ok()
            {
                let text = String::from_utf8_lossy(&bytes).to_ascii_lowercase();
                if text.contains("agentcv") || hint.is_some_and(|hint| text.contains(hint)) {
                    migration_match = Some(id.to_owned());
                }
            }
        }
    }
    Ok(cwd_match.or(migration_match))
}

#[tauri::command]
pub async fn ghostty_latest_codex_session(
    cwd: Option<String>,
    preferred_session_id: Option<String>,
    project_hint: Option<String>,
) -> Result<Option<String>, String> {
    let Some(home) = std::env::var_os("CODEX_HOME")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".codex")))
    else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let target = pty_workdir(cwd.as_deref()).ok();
        latest_codex_session(
            home.join("sessions"),
            target,
            preferred_session_id,
            project_hint,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod session_tests {
    use super::*;
    use std::time::{Duration, UNIX_EPOCH};

    #[test]
    fn prefers_known_interactive_session_before_newest_canonical_cwd_match() {
        let root = std::env::temp_dir().join(format!(
            "agentcv-session-test-{}-{}",
            std::process::id(),
            COMPANION_TEMP_ID.fetch_add(1, Ordering::Relaxed)
        ));
        let sessions = root.join("sessions");
        let rolls = sessions.join("2026/11/29");
        let project = root.join("project.agentcv");
        let other = root.join("other.agentcv");
        for dir in [&rolls, &project, &other] {
            fs::create_dir_all(dir).unwrap();
        }
        let old_id = "019ae71e-c75d-7461-9af6-38d4d1c355f1";
        let recent_id = "019ae71e-c75d-7461-9af6-38d4d1c355f2";
        let exec_id = "019ae71e-c75d-7461-9af6-38d4d1c355f3";
        let preferred_id = "019ae71e-c75d-7461-9af6-38d4d1c355f4";
        for (i, (id, cwd, source, originator)) in [
            (old_id, project.clone(), "cli", "codex-tui"),
            (recent_id, project.join("."), "cli", "codex-tui"),
            (exec_id, project.clone(), "exec", "codex_exec"),
            (preferred_id, other, "cli", "codex-tui"),
        ]
        .into_iter()
        .enumerate()
        {
            let mut file = fs::File::create(rolls.join(format!("{i}.jsonl"))).unwrap();
            writeln!(
                file,
                "{}",
                json!({
                    "type": "session_meta",
                    "payload": {"id": id, "cwd": cwd, "source": source, "originator": originator}
                })
            )
            .unwrap();
            file.set_modified(UNIX_EPOCH + Duration::from_secs(1_700_000_000 + i as u64))
                .unwrap();
        }
        let target = project.canonicalize().unwrap();
        let resolve = |preferred: Option<&str>| {
            latest_codex_session(
                sessions.clone(),
                Some(target.clone()),
                preferred.map(str::to_owned),
                None,
            )
            .unwrap()
        };
        assert_eq!(resolve(None).as_deref(), Some(recent_id));
        assert_eq!(resolve(Some(exec_id)).as_deref(), Some(recent_id));
        assert_eq!(resolve(Some(preferred_id)).as_deref(), Some(preferred_id));
        fs::remove_dir_all(root).unwrap();
    }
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
