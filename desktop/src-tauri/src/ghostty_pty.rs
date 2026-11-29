//! Native POSIX PTY host for the embedded Ghostty (`ghostty-web` WASM VT) pane
//! and external `/Applications/Ghostty.app` handoff. Zero extra Cargo crates:
//! uses `libc::openpty` + `TIOCSWINSZ` directly on Unix/macOS.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Emitter, State};

#[cfg(unix)]
use std::{
    io::{Read, Write},
    os::fd::{FromRawFd, RawFd},
    os::unix::process::CommandExt,
    process::{Child, Command, Stdio},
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

#[cfg(unix)]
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
        if let Some(map) = env {
            for (k, v) in map {
                if k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                    let escaped = v.replace('\'', "'\\''");
                    lines.push(format!("export {k}='{escaped}'"));
                }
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
