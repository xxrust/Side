//! In-process native Rust operators. The versioned C ABI carries only byte slices
//! and scalars. The library that allocated the response also frees it.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::{Instant, SystemTime, UNIX_EPOCH},
};

const BACKEND: &str = "rust-dylib";
const ABI_VERSION: &str = "agentcv-rust-operator-2";
const MAX_PIXELS: usize = 32 * 1024 * 1024;
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn digest(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn elapsed(start: Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1000.0
}

fn unique_id() -> String {
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format!(
        "{}-{}-{}",
        std::process::id(),
        time.as_nanos(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    )
}

struct TempDir(PathBuf);
impl TempDir {
    fn new(parent: &Path) -> io::Result<Self> {
        let path = parent.join(unique_id());
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&path)?;
        Ok(Self(path))
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn cache_dir() -> Result<PathBuf, String> {
    let path = std::env::temp_dir().join("agentcv-rust-ops");
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    if let Err(error) = builder.create(&path) {
        if error.kind() != io::ErrorKind::AlreadyExists {
            return Err(format!("Cannot create Rust operator cache: {error}"));
        }
    }
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o022 != 0 {
            return Err(format!("Rust operator cache must be owned by the current user and writable only by its owner: {}", path.display()));
        }
    }
    if !metadata.is_dir() {
        return Err(format!(
            "Rust operator cache is not a directory: {}",
            path.display()
        ));
    }
    Ok(path)
}

fn compiler() -> Result<PathBuf, String> {
    let candidates = [
        std::env::var("RUSTC")
            .ok()
            .filter(|s| !s.is_empty())
            .map(PathBuf::from),
        Some(PathBuf::from("rustc")),
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".cargo/bin/rustc")),
    ];
    candidates.into_iter().flatten()
        .find(|path| Command::new(path).arg("--version").output().is_ok_and(|out| out.status.success()))
        .ok_or_else(|| "Rust compiler unavailable. Set RUSTC, put rustc in PATH, or install it in $HOME/.cargo/bin.".into())
}

fn diagnostics(stderr: &[u8], source: &Path, prelude_lines: usize, user_lines: usize) -> String {
    let file = format!("{}:", source.display());
    let stderr = String::from_utf8_lossy(stderr);
    let mut user_span = false;
    let mut result = Vec::new();
    for line in stderr.lines() {
        if let Some((prefix, position)) = line.split_once(&file) {
            if let Some((number, rest)) = position.split_once(':') {
                if let Ok(number) = number.parse::<usize>() {
                    user_span = (prelude_lines + 1..=prelude_lines + user_lines).contains(&number);
                    result.push(if user_span {
                        format!("{prefix}operator.rs:{}:{rest}", number - prelude_lines)
                    } else {
                        format!("{prefix}Rust operator wrapper:{number}:{rest}")
                    });
                    continue;
                }
            }
        } else if let Some((number, rest)) = line.split_once('|') {
            if let Ok(number) = number.trim().parse::<usize>() {
                if user_span && number > prelude_lines && number <= prelude_lines + user_lines {
                    result.push(format!(
                        "{:<width$}|{rest}",
                        number - prelude_lines,
                        width = number.to_string().len() + 1
                    ));
                    continue;
                }
            }
        }
        result.push(line.to_owned());
    }
    result.join("\n")
}

struct Compilation {
    hash: String,
    path: PathBuf,
    cached: bool,
    ms: f64,
}

fn compile(code: &str) -> Result<Compilation, String> {
    if code.trim().is_empty() {
        return Err("Rust operator source is empty. Define fn run(ctx: &mut Context) -> Result<(), String>.".into());
    }
    let mut hash = Sha256::new();
    hash.update(ABI_VERSION);
    hash.update(ENTRY);
    hash.update(PRELUDE);
    hash.update(code);
    let hash = format!("{:x}", hash.finalize());
    let directory = cache_dir()?;
    let path = directory.join(format!("{hash}.{}", std::env::consts::DLL_EXTENSION));
    if path.is_file() {
        return Ok(Compilation {
            hash,
            path,
            cached: true,
            ms: 0.0,
        });
    }
    // Serialize compilation within this process. Distinct processes publish
    // complete libraries atomically, so readers never see partial output.
    static BUILD: Mutex<()> = Mutex::new(());
    let _guard = BUILD.lock().map_err(|error| error.to_string())?;
    if path.is_file() {
        return Ok(Compilation {
            hash,
            path,
            cached: true,
            ms: 0.0,
        });
    }
    let started = Instant::now();
    let rustc = compiler()?;
    let temporary = TempDir::new(&directory).map_err(|error| error.to_string())?;
    let source = temporary.0.join("wrapper.rs");
    let prelude_lines = PRELUDE.lines().count();
    // Put the ABI entry before the Prelude, keeping authored code at EOF.
    // This preserves useful rustc diagnostics for incomplete source as well.
    fs::write(&source, format!("{ENTRY}{PRELUDE}{code}\n")).map_err(|error| error.to_string())?;
    let output_path = temporary.0.join(path.file_name().unwrap());
    let output = Command::new(rustc)
        .args([
            "--edition=2021",
            "--crate-type=cdylib",
            "--crate-name",
            "agentcv_operator",
            "-C",
            "opt-level=3",
            "-C",
            "target-cpu=native",
            "-C",
            "panic=unwind",
        ])
        .arg(&source)
        .arg("-o")
        .arg(&output_path)
        .output()
        .map_err(|error| format!("Cannot start rustc: {error}"))?;
    if !output.status.success() {
        return Err(diagnostics(
            &output.stderr,
            &source,
            ENTRY.lines().count() + prelude_lines,
            code.lines().count().max(1),
        ));
    }
    match fs::hard_link(&output_path, &path) {
        Ok(()) => Ok(Compilation {
            hash,
            path,
            cached: false,
            ms: elapsed(started),
        }),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(Compilation {
            hash,
            path,
            cached: false,
            ms: elapsed(started),
        }),
        Err(error) => Err(format!("Cannot publish compiled Rust operator: {error}")),
    }
}

pub fn compile_only(code: &str) -> Result<Value, String> {
    let built = compile(code)?;
    Ok(
        json!({"ok":true,"sha256":built.hash,"cached":built.cached,"compileMs":built.ms,"dylibPath":built.path}),
    )
}

#[tauri::command]
pub async fn compile_rust_operator(code: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || compile_only(&code))
        .await
        .map_err(|error| error.to_string())?
}

type Run = unsafe extern "C" fn(
    *const u8,
    usize,
    u32,
    u32,
    *const u8,
    usize,
    *const u8,
    usize,
    u8,
    *mut *mut u8,
    *mut usize,
) -> i32;
type Free = unsafe extern "C" fn(*mut u8, usize);

#[derive(Clone, Copy)]
struct LoadedOp {
    run: Run,
    free: Free,
}

fn load(built: &Compilation) -> Result<LoadedOp, String> {
    static LOADED: OnceLock<Mutex<HashMap<String, LoadedOp>>> = OnceLock::new();
    let mut loaded = LOADED
        .get_or_init(Default::default)
        .lock()
        .map_err(|error| error.to_string())?;
    if let Some(op) = loaded.get(&built.hash) {
        return Ok(*op);
    }
    let op = open_library(&built.path)?;
    loaded.insert(built.hash.clone(), op);
    Ok(op)
}

#[cfg(unix)]
fn open_library(path: &Path) -> Result<LoadedOp, String> {
    use std::{
        ffi::{CStr, CString},
        os::unix::ffi::OsStrExt,
    };
    fn dlerror() -> String {
        let error = unsafe { libc::dlerror() };
        if error.is_null() {
            "unknown dynamic loader error".into()
        } else {
            unsafe { CStr::from_ptr(error) }
                .to_string_lossy()
                .into_owned()
        }
    }
    let path = CString::new(path.as_os_str().as_bytes()).map_err(|error| error.to_string())?;
    // Keep successful handles alive for the process, including across calls
    // made by threads started by operator code.
    unsafe {
        let handle = libc::dlopen(path.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL);
        if handle.is_null() {
            return Err(format!("Cannot load Rust operator: {}", dlerror()));
        }
        let run = libc::dlsym(handle, c"agentcv_op_run".as_ptr());
        let free = libc::dlsym(handle, c"agentcv_op_free".as_ptr());
        if run.is_null() || free.is_null() {
            let error = dlerror();
            libc::dlclose(handle);
            return Err(format!("Rust operator ABI symbols unavailable: {error}"));
        }
        Ok(LoadedOp {
            run: std::mem::transmute::<*mut libc::c_void, Run>(run),
            free: std::mem::transmute::<*mut libc::c_void, Free>(free),
        })
    }
}

#[cfg(not(unix))]
fn open_library(_: &Path) -> Result<LoadedOp, String> {
    Err("rust-dylib execution requires a Unix dynamic loader.".into())
}

struct Raster {
    w: usize,
    h: usize,
    gray: Vec<u8>,
    bgr: Vec<u8>,
}

fn dimensions(w: usize, h: usize) -> Result<usize, String> {
    w.checked_mul(h)
        .filter(|count| *count > 0 && *count <= MAX_PIXELS)
        .ok_or_else(|| format!("Invalid or oversized image dimensions: {w}×{h}"))
}

fn read_u32(bytes: &[u8], offset: usize) -> Result<u32, String> {
    let raw = bytes
        .get(offset..offset + 4)
        .ok_or("Truncated BMP header")?;
    Ok(u32::from_le_bytes(raw.try_into().unwrap()))
}

fn luma(color: &[u8]) -> u8 {
    let [b, g, r] = [color[0] as u32, color[1] as u32, color[2] as u32];
    ((1868 * b + 9617 * g + 4899 * r + 8192) >> 14) as u8
}

fn bmp_decode(bytes: &[u8]) -> Result<Raster, String> {
    if bytes.get(..2) != Some(b"BM") {
        return Err("Invalid BMP signature".into());
    }
    let dib = read_u32(bytes, 14)? as usize;
    let header_end = 14usize.checked_add(dib).ok_or("Invalid BMP DIB size")?;
    let offset = read_u32(bytes, 10)? as usize;
    if dib < 40 || header_end > offset || offset > bytes.len() || bytes[26..28] != [1, 0] {
        return Err("Unsupported BMP header".into());
    }
    let width = read_u32(bytes, 18)? as i32;
    let height = read_u32(bytes, 22)? as i32;
    if width <= 0 {
        return Err("Invalid BMP width".into());
    }
    let (w, h) = (width as usize, height.unsigned_abs() as usize);
    let count = dimensions(w, h)?;
    let bpp = u16::from_le_bytes(bytes[28..30].try_into().unwrap());
    let compression = read_u32(bytes, 30)?;
    // sips can emit a 32-bit BI_BITFIELDS BMP with the standard BGRA layout.
    let standard_bitfields = bpp == 32
        && compression == 3
        && offset >= 66
        && read_u32(bytes, 54)? == 0x00ff0000
        && read_u32(bytes, 58)? == 0x0000ff00
        && read_u32(bytes, 62)? == 0x000000ff;
    if !matches!(bpp, 8 | 24 | 32) || (compression != 0 && !standard_bitfields) {
        return Err(format!(
            "Unsupported BMP encoding (bits={bpp}, compression={compression})"
        ));
    }
    let channels = bpp as usize / 8;
    let stride = (w * channels + 3) & !3;
    let rows = bytes
        .get(offset..offset + stride * h)
        .ok_or("Truncated BMP pixel data")?;
    let palette = if bpp == 8 {
        let declared = read_u32(bytes, 46)? as usize;
        let entries = if declared == 0 { 256 } else { declared };
        if entries > 256 || offset - header_end < entries * 4 {
            return Err("Invalid BMP palette".into());
        }
        &bytes[header_end..header_end + entries * 4]
    } else {
        &[]
    };
    let mut gray = Vec::with_capacity(count);
    let mut bgr = Vec::with_capacity(count * 3);
    if bpp == 8
        && palette
            .chunks_exact(4)
            .enumerate()
            .all(|(i, e)| e[..3] == [i as u8; 3])
    {
        let entries = palette.len() / 4;
        bgr.resize(count * 3, 0);
        for (y, output) in bgr.chunks_exact_mut(w * 3).enumerate() {
            let row = if height < 0 { y } else { h - 1 - y };
            let input = &rows[row * stride..row * stride + w];
            if entries < 256 && input.iter().any(|&g| usize::from(g) >= entries) {
                return Err("BMP palette index out of range".into());
            }
            gray.extend_from_slice(input);
            for (&g, pixel) in input.iter().zip(output.chunks_exact_mut(3)) {
                pixel.fill(g);
            }
        }
        return Ok(Raster { w, h, gray, bgr });
    }
    for y in 0..h {
        let row = if height < 0 { y } else { h - 1 - y };
        for pixel in rows[row * stride..row * stride + w * channels].chunks_exact(channels) {
            let color = if bpp == 8 {
                let index = pixel[0] as usize * 4;
                palette
                    .get(index..index + 3)
                    .ok_or("BMP palette index out of range")?
            } else {
                &pixel[..3]
            };
            bgr.extend_from_slice(color);
            gray.push(luma(color));
        }
    }
    Ok(Raster { w, h, gray, bgr })
}

fn bmp_encode(w: usize, h: usize, channels: usize, pixels: &[u8]) -> Result<Vec<u8>, String> {
    let count = dimensions(w, h)?;
    if !matches!(channels, 1 | 3) || pixels.len() != count * channels {
        return Err("Rust operator returned invalid image channels or byte count".into());
    }
    let offset = if channels == 1 { 1078 } else { 54 };
    let row_len = w * channels;
    let stride = (row_len + 3) & !3;
    let size = offset + stride * h;
    let mut bmp = vec![0; size];
    bmp[..2].copy_from_slice(b"BM");
    bmp[2..6].copy_from_slice(&(size as u32).to_le_bytes());
    bmp[10..14].copy_from_slice(&(offset as u32).to_le_bytes());
    bmp[14..18].copy_from_slice(&40u32.to_le_bytes());
    bmp[18..22].copy_from_slice(&(w as i32).to_le_bytes());
    bmp[22..26].copy_from_slice(&(h as i32).to_le_bytes());
    bmp[26..28].copy_from_slice(&1u16.to_le_bytes());
    bmp[28..30].copy_from_slice(&((channels * 8) as u16).to_le_bytes());
    bmp[34..38].copy_from_slice(&((stride * h) as u32).to_le_bytes());
    if channels == 1 {
        bmp[46..50].copy_from_slice(&256u32.to_le_bytes());
        for (index, color) in bmp[54..offset].chunks_exact_mut(4).enumerate() {
            color[..3].fill(index as u8);
        }
    }
    for (src, dst) in pixels
        .chunks_exact(row_len)
        .rev()
        .zip(bmp[offset..].chunks_exact_mut(stride))
    {
        dst[..row_len].copy_from_slice(src);
    }
    Ok(bmp)
}

fn decode(bytes: &[u8]) -> Result<Raster, String> {
    if bytes.starts_with(b"BM") {
        return bmp_decode(bytes);
    }
    #[cfg(target_os = "macos")]
    {
        let temporary = TempDir::new(&std::env::temp_dir()).map_err(|error| error.to_string())?;
        let input = temporary.0.join("original");
        let output = temporary.0.join("decoded.bmp");
        fs::write(&input, bytes).map_err(|error| error.to_string())?;
        let converted = Command::new("/usr/bin/sips")
            .args(["-s", "format", "bmp"])
            .arg(&input)
            .arg("--out")
            .arg(&output)
            .output()
            .map_err(|error| error.to_string())?;
        if !converted.status.success() {
            return Err(format!(
                "sips could not decode image: {}",
                String::from_utf8_lossy(&converted.stderr).trim()
            ));
        }
        bmp_decode(&fs::read(output).map_err(|error| error.to_string())?)
    }
    #[cfg(not(target_os = "macos"))]
    Err(
        "This platform requires BMP input for Rust operators. PNG/JPEG conversion uses macOS sips."
            .into(),
    )
}

fn image_bytes(image: &Value) -> Result<Vec<u8>, String> {
    if let Some(reference) = image.get("assetRef") {
        let root = reference["root"]
            .as_str()
            .ok_or("Original image asset requires a root")?;
        return crate::workspace::read_workspace_asset_bytes(Path::new(root), reference);
    }
    if let Some(url) = image["dataUrl"]
        .as_str()
        .or_else(|| image["dataURL"].as_str())
    {
        let (header, body) = url.split_once(',').ok_or("Invalid image data URL")?;
        if !header.starts_with("data:") || !header.ends_with(";base64") {
            return Err("Expected a base64 image data URL".into());
        }
        return STANDARD.decode(body).map_err(|error| error.to_string());
    }
    let path = image["path"]
        .as_str()
        .ok_or("Original image requires a data URL, assetRef or path")?;
    fs::read(path).map_err(|error| format!("Cannot read original image: {error}"))
}

fn decode_original(image: &Value) -> Result<Raster, String> {
    let original = crate::original_resources::lookup(image)?;
    let storage;
    let bytes = if let Some(original) = &original {
        original.bytes.as_slice()
    } else {
        storage = image_bytes(image)?;
        if image["source"]["contentSha256"]
            .as_str()
            .is_some_and(|hash| digest(&storage) != hash)
        {
            return Err("Original image content SHA-256 mismatch".into());
        }
        &storage
    };
    let raster = decode(bytes)?;
    for (field, actual) in [("width", raster.w), ("height", raster.h)] {
        if image[field]
            .as_u64()
            .is_some_and(|expected| expected != actual as u64)
        {
            return Err(format!(
                "Original image {field} does not match its source binding"
            ));
        }
    }
    Ok(raster)
}

fn decode_upstream(artifact: &Value) -> Result<Raster, String> {
    let memory;
    let owned;
    let bytes = if let Some(reference) = artifact.get("memoryRef") {
        memory = crate::memory_resources::read(reference)?;
        memory.as_slice()
    } else {
        owned = image_bytes(artifact)?;
        owned.as_slice()
    };
    if artifact["sha256"]
        .as_str()
        .is_some_and(|hash| digest(bytes) != hash)
    {
        return Err("Upstream image content SHA-256 mismatch".into());
    }
    if artifact["rasterEncoding"] == "raw-le" {
        let w = artifact["width"].as_u64().unwrap_or(0) as usize;
        let h = artifact["height"].as_u64().unwrap_or(0) as usize;
        let channels = artifact["channels"].as_u64().unwrap_or(0) as usize;
        let count = dimensions(w, h)?;
        let depth = match artifact["dtype"].as_str() {
            Some("uint8") => 1,
            Some("uint16") => 2,
            _ => return Err("Unsupported upstream raster depth".into()),
        };
        if !matches!(channels, 1 | 3 | 4) || bytes.len() != count * channels * depth {
            return Err("Invalid upstream raw raster dimensions".into());
        }
        let mut gray = Vec::with_capacity(count);
        let mut bgr = Vec::with_capacity(count * 3);
        for pixel in bytes.chunks_exact(channels * depth) {
            let sample = |channel: usize| pixel[(channel + 1) * depth - 1];
            let color = if channels == 1 {
                [sample(0); 3]
            } else {
                [sample(0), sample(1), sample(2)]
            };
            bgr.extend_from_slice(&color);
            gray.push(luma(&color));
        }
        return Ok(Raster { w, h, gray, bgr });
    }
    decode(bytes)
}

fn append_raster(gray: &mut Vec<u8>, bgr: &mut Vec<u8>, raster: Raster) -> Result<Value, String> {
    let end = gray.len() + raster.gray.len();
    if end > MAX_PIXELS {
        return Err("Combined operator images exceed the pixel budget".into());
    }
    let descriptor = json!({"offset":gray.len(),"width":raster.w,"height":raster.h});
    gray.extend(raster.gray);
    bgr.extend(raster.bgr);
    Ok(descriptor)
}

struct ResponseBuffer {
    ptr: *mut u8,
    len: usize,
    free: Free,
}
impl Drop for ResponseBuffer {
    fn drop(&mut self) {
        if !self.ptr.is_null() {
            unsafe { (self.free)(self.ptr, self.len) };
        }
    }
}

struct Frame<'a>(&'a [u8]);
impl<'a> Frame<'a> {
    fn take(&mut self, size: usize) -> Result<&'a [u8], String> {
        let (value, tail) = self
            .0
            .split_at_checked(size)
            .ok_or("Truncated Rust operator response")?;
        self.0 = tail;
        Ok(value)
    }
    fn number(&mut self) -> Result<usize, String> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()) as usize)
    }
    fn blob(&mut self) -> Result<&'a [u8], String> {
        let size = self.number()?;
        self.take(size)
    }
    fn string(&mut self) -> Result<&'a str, String> {
        std::str::from_utf8(self.blob()?).map_err(|error| error.to_string())
    }
}

pub fn execute(request: &Value) -> Result<Value, String> {
    let started = Instant::now();
    let code = request["code"]
        .as_str()
        .ok_or("Missing Rust operator code")?;
    let mode = request["artifactMode"].as_str().unwrap_or("inline");
    let render_diagnostics = mode != "inspection"
        || request["procedureValueCapture"] == "full"
        || request.get("previewMaxDimension").is_some();
    let run_id = format!("rust-{}", unique_id());
    let scope = request["runtimeSessionId"].as_str().unwrap_or(&run_id);
    let source = &request["sourceBinding"];
    let parameters = request
        .get("parameters")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let mut report = json!({
        "runId":run_id, "backend":BACKEND, "executionBackend":BACKEND, "language":"rust",
        "artifactMode":mode, "code":code, "codeSha256":digest(code), "parameters":parameters,
        "sourceBinding":source, "source":source["images"][0], "dispatchSourceBinding":source,
        "artifacts":[], "structuredLayers":[], "result":null,
    });
    let mut stats = (0.0, 0.0, 0.0);
    let outcome = (|| {
        let compile_started = Instant::now();
        let built = compile(code).inspect_err(|_| stats.0 = elapsed(compile_started))?;
        stats.0 = built.ms;
        let operator = load(&built)?;
        let images = request["images"]
            .as_array()
            .filter(|images| (1..=16).contains(&images.len()))
            .ok_or("Rust operators require 1–16 original images")?;
        let mut records = Vec::with_capacity(images.len());
        let mut gray = Vec::new();
        let mut bgr = Vec::new();
        for image in images {
            let mut descriptor = append_raster(&mut gray, &mut bgr, decode_original(image)?)?;
            descriptor["id"] = image["id"].clone();
            descriptor["name"] = image["name"].clone();
            records.push(descriptor);
        }
        let w = records[0]["width"].as_u64().unwrap() as u32;
        let h = records[0]["height"].as_u64().unwrap() as u32;
        let mut upstream = request
            .get("upstream")
            .cloned()
            .unwrap_or_else(|| json!({}));
        let mut upstream_images = serde_json::Map::new();
        if let Some(inputs) = upstream.as_object_mut() {
            for (slot, input) in inputs {
                let artifact = &mut input["artifact"];
                if artifact["type"] == "image" {
                    let raster = decode_upstream(artifact)?;
                    upstream_images
                        .insert(slot.clone(), append_raster(&mut gray, &mut bgr, raster)?);
                } else if artifact["type"] == "json" && artifact.get("data").is_none() {
                    if let Some(reference) = artifact.get("memoryRef") {
                        let bytes = crate::memory_resources::read(reference)?;
                        artifact["data"] =
                            serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
                    }
                }
            }
        }
        let step_id = request["runtimePlan"]["nodeId"].as_str().unwrap_or("run");
        let input = serde_json::to_vec(&json!({"parameters":parameters,"upstream":upstream,
            "images":records,"upstreamImages":upstream_images,"stepId":format!("{step_id}#1"),
            "referenceInputs":request["referenceInputs"],"sourceBinding":source}))
        .map_err(|error| error.to_string())?;
        let mut buffer = ResponseBuffer {
            ptr: std::ptr::null_mut(),
            len: 0,
            free: operator.free,
        };
        let process_started = Instant::now();
        let status = unsafe {
            (operator.run)(
                input.as_ptr(),
                input.len(),
                w,
                h,
                gray.as_ptr(),
                gray.len(),
                bgr.as_ptr(),
                bgr.len(),
                render_diagnostics as u8,
                &mut buffer.ptr,
                &mut buffer.len,
            )
        };
        stats.1 = elapsed(process_started);
        if buffer.ptr.is_null() || buffer.len > isize::MAX as usize {
            return Err("Rust operator returned an invalid response buffer".into());
        }
        let mut frame = Frame(unsafe { std::slice::from_raw_parts(buffer.ptr, buffer.len) });
        let payload: Value =
            serde_json::from_slice(frame.blob()?).map_err(|error| error.to_string())?;
        if status != 0 {
            return Err(payload["error"]
                .as_str()
                .unwrap_or("Rust operator execution failed")
                .to_owned());
        }
        let mut artifacts = payload["artifacts"]
            .as_array()
            .ok_or("Invalid Rust operator artifacts")?
            .clone();
        let mut ids = std::collections::HashSet::new();
        for artifact in &mut artifacts {
            let id = artifact["id"].as_str().ok_or("Missing Rust artifact ID")?;
            if !ids.insert(id.to_owned()) {
                return Err(format!("Duplicate artifact ID: {id}"));
            }
            artifact["source"] = source.clone();
            if artifact["type"] == "image" && artifact["pixelRetention"] == "metadata-only" {
                continue;
            }
            let data = serde_json::to_vec(&artifact["data"]).map_err(|error| error.to_string())?;
            artifact["sha256"] = json!(digest(&data));
            artifact["bytes"] = json!(data.len());
            artifact["hostBytesVerified"] = json!(true);
        }
        let image_count = frame.number()?;
        for _ in 0..image_count {
            let id = frame.string()?;
            if !ids.insert(id.to_owned()) {
                return Err(format!("Duplicate artifact ID: {id}"));
            }
            let label = frame.string()?;
            let (width, height, channels) = (frame.number()?, frame.number()?, frame.number()?);
            let raw = frame.blob()?;
            let bmp = bmp_encode(width, height, channels, raw)?;
            let reference = crate::memory_resources::retain(scope, &run_id, id, "image/bmp", bmp)?;
            artifacts.push(json!({"id":id,"name":format!("{id}.bmp"),"label":label,"type":"image",
                "width":width,"height":height,"channels":channels,"dtype":"uint8",
                "binary":channels==1 && raw.iter().all(|&value| value==0 || value==255),
                "mime":"image/bmp","source":source,"memoryRef":reference,
                "dataUrl":crate::memory_resources::url(&reference),"sha256":reference["sha256"],
                "bytes":reference["bytes"],"hostBytesVerified":true,"pixelRetention":"current-workpiece-memory"}));
        }
        if !frame.0.is_empty() {
            return Err("Trailing bytes in Rust operator response".into());
        }
        report["procedureTrace"] = json!({"schema":"agentcv-procedure-trace-1","nodes":[{
            "id":step_id, "instanceId":format!("{step_id}#1"), "kind":"step", "status":"SUCCEEDED",
            "durationMs":stats.1, "parameters":parameters, "justification":request["justification"],
            "documentation":request["documentation"],
            "outputs":if payload["result"].is_object(){payload["result"].clone()}else{json!({"value":payload["result"]})},
            "artifactIds":artifacts.iter().map(|artifact| &artifact["id"]).collect::<Vec<_>>()
        }]});
        report["artifacts"] = json!(artifacts);
        report["structuredLayers"] = payload["structuredLayers"].clone();
        report["result"] = payload["result"].clone();
        stats.2 = payload["programMs"].as_f64().unwrap_or(stats.1);
        Ok::<(), String>(())
    })();
    report["status"] = json!(if outcome.is_ok() {
        "SUCCEEDED"
    } else {
        "FAILED"
    });
    report["execution"] =
        json!({"status":if outcome.is_ok() {"COMPLETED"}else{"FAULT"},"backend":BACKEND});
    if let Err(error) = outcome {
        report["execution"]["reason"] = json!("RUNTIME_FAILURE");
        report["execution"]["error"] = json!(error);
        report["error"] = json!(error);
        report["stderr"] = json!(error);
    }
    let total = elapsed(started);
    report["durationMs"] = json!(total);
    report["timing"] = json!({"programMs":stats.2,"native":{"backend":BACKEND,"compileMs":stats.0,
        "processMs":stats.1,"totalMs":total,"artifactMode":mode}});
    Ok(report)
}

const ENTRY: &str = r#"
#[no_mangle]
pub unsafe extern "C" fn agentcv_op_run(
    input_ptr: *const u8,
    input_len: usize,
    img_w: u32,
    img_h: u32,
    gray_ptr: *const u8,
    gray_len: usize,
    bgr_ptr: *const u8,
    bgr_len: usize,
    render_diagnostics: u8,
    out_ptr: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    use std::{
        panic::{catch_unwind, AssertUnwindSafe},
        slice,
    };
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let input = std::str::from_utf8(slice::from_raw_parts(input_ptr, input_len))
            .map_err(|error| error.to_string())?;
        let gray = slice::from_raw_parts(gray_ptr, gray_len);
        let bgr = slice::from_raw_parts(bgr_ptr, bgr_len);
        let mut ctx = Context::new(
            input,
            img_w as usize,
            img_h as usize,
            gray,
            bgr,
            render_diagnostics != 0,
        )?;
        let started = std::time::Instant::now();
        run(&mut ctx)?;
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        ctx.finish(ms)
    }));
    let (status, buffer) = match outcome {
        Ok(Ok(buffer)) => (0, buffer),
        failure => {
            let message = match failure {
                Ok(Err(error)) => error,
                Err(panic) => {
                    let message = panic
                        .downcast_ref::<String>()
                        .map(String::as_str)
                        .or_else(|| panic.downcast_ref::<&str>().copied())
                        .unwrap_or("non-string panic")
                        .to_owned();
                    // A user panic payload may itself panic in Drop.
                    let _ =
                        catch_unwind(AssertUnwindSafe(|| drop(panic))).map_err(std::mem::forget);
                    format!("Rust operator panicked: {message}")
                }
                _ => unreachable!(),
            };
            let json = JsonBuilder::object().field("error", message).build();
            let mut buffer = Vec::new();
            if agentcv_prelude::push_blob(&mut buffer, json.as_bytes()).is_err() {
                return 2;
            }
            buffer.extend_from_slice(&0u32.to_le_bytes());
            (1, buffer)
        }
    };
    let buffer = buffer.into_boxed_slice();
    *out_len = buffer.len();
    *out_ptr = Box::into_raw(buffer) as *mut u8;
    status
}

#[no_mangle]
pub unsafe extern "C" fn agentcv_op_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }
}
"#;

// Embedded directly in the rustc translation unit, with no crate dependencies.
const PRELUDE: &str = r#"
mod agentcv_prelude {
    use std::collections::{BTreeMap, VecDeque};

    #[derive(Clone, Debug, PartialEq)]
    pub enum Json {
        Null,
        Bool(bool),
        Number(String),
        String(String),
        Array(Vec<Json>),
        Object(BTreeMap<String, Json>),
    }

    impl Json {
        pub fn parse(input: &str) -> Result<Self, String> {
            let mut parser = JsonParser { remaining: input };
            let value = parser.value(0)?;
            parser.whitespace();
            if !parser.remaining.is_empty() {
                return Err("Trailing JSON content".into());
            }
            Ok(value)
        }

        pub fn get(&self, key: &str) -> Option<&Self> {
            match self {
                Self::Object(items) => items.get(key),
                Self::Array(items) => items.get(key.parse::<usize>().ok()?),
                _ => None,
            }
        }

        pub fn path(&self, path: &str) -> Option<&Self> {
            self.get(path)
                .or_else(|| path.split('.').try_fold(self, |value, key| value.get(key)))
        }

        pub fn as_str(&self) -> Option<&str> {
            if let Self::String(value) = self {
                Some(value)
            } else {
                None
            }
        }

        pub fn as_array(&self) -> Option<&[Self]> {
            if let Self::Array(value) = self {
                Some(value)
            } else {
                None
            }
        }

        pub fn as_bool(&self) -> Option<bool> {
            if let Self::Bool(value) = self {
                Some(*value)
            } else {
                None
            }
        }

        pub fn as_f64(&self) -> Option<f64> {
            self.number()
                .and_then(|value| value.parse::<f64>().ok())
                .filter(|value| value.is_finite())
        }

        pub fn as_i64(&self) -> Option<i64> {
            self.number()?.parse().ok()
        }
        pub fn as_usize(&self) -> Option<usize> {
            self.number()?.parse().ok()
        }

        fn number(&self) -> Option<&str> {
            if let Self::Number(value) = self {
                Some(value)
            } else {
                None
            }
        }

        pub fn to_json(&self) -> String {
            let mut output = String::new();
            self.write_json(&mut output);
            output
        }

        fn write_json(&self, output: &mut String) {
            match self {
                Self::Null => output.push_str("null"),
                Self::Bool(value) => output.push_str(if *value { "true" } else { "false" }),
                Self::Number(value) => output.push_str(value),
                Self::String(value) => {
                    use std::fmt::Write;
                    output.push('"');
                    for c in value.chars() {
                        match c {
                            '"' => output.push_str("\\\""),
                            '\\' => output.push_str("\\\\"),
                            c if c < ' ' => {
                                write!(output, "\\u{:04x}", c as u32).unwrap();
                            }
                            _ => output.push(c),
                        }
                    }
                    output.push('"');
                }
                Self::Array(items) => {
                    output.push('[');
                    for (index, item) in items.iter().enumerate() {
                        if index > 0 {
                            output.push(',');
                        }
                        item.write_json(output);
                    }
                    output.push(']');
                }
                Self::Object(items) => {
                    output.push('{');
                    for (index, (key, value)) in items.iter().enumerate() {
                        if index > 0 {
                            output.push(',');
                        }
                        Self::String(key.clone()).write_json(output);
                        output.push(':');
                        value.write_json(output);
                    }
                    output.push('}');
                }
            }
        }
    }

    impl From<&str> for Json {
        fn from(value: &str) -> Self {
            Self::String(value.into())
        }
    }
    impl From<String> for Json {
        fn from(value: String) -> Self {
            Self::String(value)
        }
    }
    impl From<bool> for Json {
        fn from(value: bool) -> Self {
            Self::Bool(value)
        }
    }
    impl From<Vec<Json>> for Json {
        fn from(value: Vec<Json>) -> Self {
            Self::Array(value)
        }
    }
    macro_rules! json_integer {
    ($($ty:ty),*) => { $(
        impl From<$ty> for Json {
            fn from(value: $ty) -> Self { Self::Number(value.to_string()) }
        }
    )* };
}
    json_integer!(i32, i64, isize, u8, u32, u64, usize);
    impl From<f64> for Json {
        fn from(value: f64) -> Self {
            if value.is_finite() {
                Self::Number(value.to_string())
            } else {
                Self::Null
            }
        }
    }
    impl From<f32> for Json {
        fn from(value: f32) -> Self {
            Self::from(f64::from(value))
        }
    }

    #[derive(Default)]
    pub struct JsonBuilder(BTreeMap<String, Json>);
    impl JsonBuilder {
        pub fn object() -> Self {
            Self::default()
        }
        pub fn field(mut self, key: &str, value: impl Into<Json>) -> Self {
            self.0.insert(key.into(), value.into());
            self
        }
        pub fn raw(self, key: &str, value: &str) -> Result<Self, String> {
            Ok(self.field(key, Json::parse(value)?))
        }
        pub fn value(self) -> Json {
            Json::Object(self.0)
        }
        pub fn build(self) -> String {
            self.value().to_json()
        }
    }
    impl From<JsonBuilder> for Json {
        fn from(value: JsonBuilder) -> Self {
            value.value()
        }
    }

    struct JsonParser<'a> {
        remaining: &'a str,
    }
    impl JsonParser<'_> {
        fn whitespace(&mut self) {
            self.remaining = self.remaining.trim_start_matches([' ', '\n', '\t', '\r']);
        }

        fn take(&mut self, prefix: &str) -> bool {
            if let Some(rest) = self.remaining.strip_prefix(prefix) {
                self.remaining = rest;
                true
            } else {
                false
            }
        }

        fn expect(&mut self, prefix: &str) -> Result<(), String> {
            if self.take(prefix) {
                Ok(())
            } else {
                Err(format!("Expected JSON token {prefix:?}"))
            }
        }

        fn value(&mut self, depth: usize) -> Result<Json, String> {
            if depth > 128 {
                return Err("JSON nesting exceeds 128 levels".into());
            }
            self.whitespace();
            match self.remaining.as_bytes().first() {
                Some(b'"') => Ok(Json::String(self.string()?)),
                Some(b'{') => {
                    self.expect("{")?;
                    self.whitespace();
                    let mut fields = BTreeMap::new();
                    if !self.take("}") {
                        loop {
                            self.whitespace();
                            let key = self.string()?;
                            self.whitespace();
                            self.expect(":")?;
                            fields.insert(key, self.value(depth + 1)?);
                            self.whitespace();
                            if self.take("}") {
                                break;
                            }
                            self.expect(",")?;
                        }
                    }
                    Ok(Json::Object(fields))
                }
                Some(b'[') => {
                    self.expect("[")?;
                    self.whitespace();
                    let mut items = Vec::new();
                    if !self.take("]") {
                        loop {
                            items.push(self.value(depth + 1)?);
                            self.whitespace();
                            if self.take("]") {
                                break;
                            }
                            self.expect(",")?;
                        }
                    }
                    Ok(Json::Array(items))
                }
                Some(b't') => {
                    self.expect("true")?;
                    Ok(Json::Bool(true))
                }
                Some(b'f') => {
                    self.expect("false")?;
                    Ok(Json::Bool(false))
                }
                Some(b'n') => {
                    self.expect("null")?;
                    Ok(Json::Null)
                }
                Some(b'-' | b'0'..=b'9') => self.numeric(),
                _ => Err("Invalid JSON value".into()),
            }
        }

        fn digits(&mut self) -> Result<(), String> {
            let count = self
                .remaining
                .bytes()
                .take_while(u8::is_ascii_digit)
                .count();
            if count == 0 {
                return Err("Expected JSON digits".into());
            }
            self.remaining = &self.remaining[count..];
            Ok(())
        }

        fn numeric(&mut self) -> Result<Json, String> {
            let start = self.remaining;
            self.take("-");
            if !self.take("0") {
                self.digits()?;
            }
            if self.take(".") {
                self.digits()?;
            }
            if self.take("e") || self.take("E") {
                if !self.take("+") {
                    self.take("-");
                }
                self.digits()?;
            }
            Ok(Json::Number(
                start[..start.len() - self.remaining.len()].into(),
            ))
        }

        fn hex(&mut self) -> Result<u32, String> {
            let hex = self
                .remaining
                .get(..4)
                .filter(|value| value.bytes().all(|byte| byte.is_ascii_hexdigit()))
                .ok_or("Invalid JSON Unicode escape")?;
            self.remaining = &self.remaining[4..];
            Ok(u32::from_str_radix(hex, 16).unwrap())
        }

        fn string(&mut self) -> Result<String, String> {
            self.expect("\"")?;
            let mut result = String::new();
            while let Some(c) = self.remaining.chars().next() {
                self.remaining = &self.remaining[c.len_utf8()..];
                match c {
                    '"' => return Ok(result),
                    '\\' => {
                        let code = *self
                            .remaining
                            .as_bytes()
                            .first()
                            .ok_or("Incomplete JSON escape")?;
                        if !code.is_ascii() {
                            return Err("Invalid JSON escape".into());
                        }
                        self.remaining = &self.remaining[1..];
                        result.push(match code {
                            b'"' => '"',
                            b'\\' => '\\',
                            b'/' => '/',
                            b'b' => '\u{8}',
                            b'f' => '\u{c}',
                            b'n' => '\n',
                            b'r' => '\r',
                            b't' => '\t',
                            b'u' => {
                                let mut scalar = self.hex()?;
                                if (0xd800..=0xdbff).contains(&scalar) {
                                    self.expect("\\u")?;
                                    let low = self.hex()?;
                                    if !(0xdc00..=0xdfff).contains(&low) {
                                        return Err("Invalid JSON surrogate pair".into());
                                    }
                                    scalar = 0x10000 + ((scalar - 0xd800) << 10) + low - 0xdc00;
                                }
                                char::from_u32(scalar).ok_or("Invalid JSON Unicode scalar")?
                            }
                            _ => return Err("Invalid JSON escape".into()),
                        });
                    }
                    c if c < ' ' => return Err("Unescaped JSON control character".into()),
                    _ => result.push(c),
                }
            }
            Err("Unterminated JSON string".into())
        }
    }

    /// Packed, top-down pixels, with three BGR bytes for every gray byte.
    #[derive(Clone, Copy, Debug)]
    pub struct ImageView<'a> {
        pub width: usize,
        pub height: usize,
        pub gray: &'a [u8],
        pub bgr: &'a [u8],
    }
    impl ImageView<'_> {
        pub fn gray_at(&self, x: usize, y: usize) -> u8 {
            assert!(x < self.width && y < self.height, "pixel outside image");
            self.gray[y * self.width + x]
        }

        /// Bilinear interpolation with replicated edge pixels.
        pub fn sample_bilinear(&self, x: f64, y: f64) -> f64 {
            if self.width == 0 || self.height == 0 || x.is_nan() || y.is_nan() {
                return f64::NAN;
            }
            let x = x.clamp(0.0, (self.width - 1) as f64);
            let y = y.clamp(0.0, (self.height - 1) as f64);
            let (x0, y0) = (x as usize, y as usize);
            let (x1, y1) = ((x0 + 1).min(self.width - 1), (y0 + 1).min(self.height - 1));
            let (dx, dy) = (x - x0 as f64, y - y0 as f64);
            let top =
                f64::from(self.gray_at(x0, y0)) * (1.0 - dx) + f64::from(self.gray_at(x1, y0)) * dx;
            let bottom =
                f64::from(self.gray_at(x0, y1)) * (1.0 - dx) + f64::from(self.gray_at(x1, y1)) * dx;
            top * (1.0 - dy) + bottom * dy
        }
    }

    pub type Params = Json;

    struct SavedImage {
        id: String,
        label: String,
        width: usize,
        height: usize,
        channels: usize,
        pixels: Vec<u8>,
    }

    pub struct Context<'a> {
        pub image: ImageView<'a>,
        pub images: Vec<ImageView<'a>>,
        pub image_records: Vec<Json>,
        pub render_diagnostics: bool,
        pub parameters: Params,
        pub upstream: Json,
        pub upstream_images: BTreeMap<String, ImageView<'a>>,
        pub reference_inputs: Json,
        pub source_binding: Json,
        step_id: String,
        result: Json,
        checks: Vec<Json>,
        artifacts: Vec<Json>,
        layers: Vec<Json>,
        raster_outputs: Vec<SavedImage>,
        error: Option<String>,
    }

    impl<'a> Context<'a> {
        pub(super) fn new(
            input: &str,
            w: usize,
            h: usize,
            gray: &'a [u8],
            bgr: &'a [u8],
            render: bool,
        ) -> Result<Self, String> {
            let input = Json::parse(input)?;
            let field = |key| input.get(key).cloned().unwrap_or(Json::Null);
            let view = |w: usize, h: usize, offset: usize| -> Result<ImageView<'a>, String> {
                let end = w
                    .checked_mul(h)
                    .and_then(|count| offset.checked_add(count))
                    .ok_or("Invalid image dimensions")?;
                let gray = gray.get(offset..end).ok_or("Missing gray pixels")?;
                let bgr = bgr.get(offset * 3..end * 3).ok_or("Missing BGR pixels")?;
                Ok(ImageView {
                    width: w,
                    height: h,
                    gray,
                    bgr,
                })
            };
            let from_record = |record: &Json| {
                view(
                    record
                        .get("width")
                        .and_then(Json::as_usize)
                        .ok_or("Missing image width")?,
                    record
                        .get("height")
                        .and_then(Json::as_usize)
                        .ok_or("Missing image height")?,
                    record
                        .get("offset")
                        .and_then(Json::as_usize)
                        .ok_or("Missing image offset")?,
                )
            };
            let image_records = input
                .get("images")
                .and_then(Json::as_array)
                .unwrap_or_default()
                .to_vec();
            let images = image_records
                .iter()
                .map(from_record)
                .collect::<Result<_, _>>()?;
            let mut upstream_images = BTreeMap::new();
            if let Some(Json::Object(records)) = input.get("upstreamImages") {
                for (slot, record) in records {
                    upstream_images.insert(slot.clone(), from_record(record)?);
                }
            }
            Ok(Self {
                image: view(w, h, 0)?,
                images,
                image_records,
                render_diagnostics: render,
                parameters: field("parameters"),
                upstream: field("upstream"),
                upstream_images,
                reference_inputs: field("referenceInputs"),
                source_binding: field("sourceBinding"),
                step_id: input
                    .get("stepId")
                    .and_then(Json::as_str)
                    .unwrap_or("run#1")
                    .into(),
                result: Json::Object(BTreeMap::new()),
                checks: Vec::new(),
                artifacts: Vec::new(),
                layers: Vec::new(),
                raster_outputs: Vec::new(),
                error: None,
            })
        }

        pub fn param_f64(&self, key: &str, default: f64) -> f64 {
            self.parameters
                .path(key)
                .and_then(Json::as_f64)
                .unwrap_or(default)
        }
        pub fn param_i64(&self, key: &str, default: i64) -> i64 {
            self.parameters
                .path(key)
                .and_then(Json::as_i64)
                .unwrap_or(default)
        }
        pub fn param_usize(&self, key: &str, default: usize) -> usize {
            self.parameters
                .path(key)
                .and_then(Json::as_usize)
                .unwrap_or(default)
        }
        pub fn param_bool(&self, key: &str, default: bool) -> bool {
            self.parameters
                .path(key)
                .and_then(Json::as_bool)
                .unwrap_or(default)
        }
        pub fn param_str<'b>(&'b self, key: &str, default: &'b str) -> &'b str {
            self.parameters
                .path(key)
                .and_then(Json::as_str)
                .unwrap_or(default)
        }

        fn parse_output(&mut self, input: &str, label: &str) -> Option<Json> {
            match Json::parse(input) {
                Ok(value) => Some(value),
                Err(error) => {
                    self.error
                        .get_or_insert_with(|| format!("{label}: {error}"));
                    None
                }
            }
        }

        pub fn set_result_json(&mut self, json: &str) {
            if let Some(result) = self.parse_output(json, "result") {
                self.result = result;
            }
        }

        pub fn add_boundary_check(
            &mut self,
            id: &str,
            status: &str,
            actual_json: &str,
            threshold_json: &str,
        ) {
            if let (Some(actual), Some(threshold)) = (
                self.parse_output(actual_json, "boundary actual"),
                self.parse_output(threshold_json, "boundary threshold"),
            ) {
                self.checks.push(
                    JsonBuilder::object()
                        .field("id", id)
                        .field("status", status)
                        .field("actual", actual)
                        .field("threshold", threshold)
                        .value(),
                );
            }
        }

        fn json_artifact(&mut self, id: &str, section: &str, data: Json) {
            self.artifacts.push(
                JsonBuilder::object()
                    .field("id", id)
                    .field("name", format!("{id}.json"))
                    .field("type", "json")
                    .field("mime", "application/json")
                    .field("section", section)
                    .field("data", data)
                    .value(),
            );
        }

        pub fn save_json_artifact(&mut self, id: &str, section: &str, json: &str) {
            if let Some(data) = self.parse_output(json, id) {
                self.json_artifact(id, section, data);
            }
        }

        pub fn save_layers_json(&mut self, id: &str, json: &str) {
            let Some(value) = self.parse_output(json, id) else {
                return;
            };
            let mut layers = match value {
                Json::Array(layers) => layers,
                layer @ Json::Object(_) => vec![layer],
                _ => {
                    self.error
                        .get_or_insert_with(|| format!("{id}: expected layer objects"));
                    return;
                }
            };
            for layer in &mut layers {
                let Json::Object(fields) = layer else {
                    self.error
                        .get_or_insert_with(|| format!("{id}: expected a layer object"));
                    return;
                };
                fields.entry("id".into()).or_insert_with(|| Json::from(id));
                if self.image_records.len() == 1 {
                    if let Some(image_id) = self.image_records[0]
                        .get("id")
                        .filter(|value| value.as_str().is_some())
                    {
                        fields
                            .entry("imageId".into())
                            .or_insert_with(|| image_id.clone());
                    }
                }
                if let Some(image_id) = fields.get("imageId").cloned() {
                    fields.entry("sourceId".into()).or_insert(image_id);
                }
                fields
                    .entry("stepId".into())
                    .or_insert_with(|| Json::from(self.step_id.as_str()));
            }
            self.layers.extend(layers.iter().cloned());
            self.json_artifact(id, "tool", Json::Array(layers));
        }

        pub fn save_image_descriptor(
            &mut self,
            id: &str,
            label: &str,
            w: usize,
            h: usize,
            channels: usize,
        ) {
            self.artifacts.push(
                JsonBuilder::object()
                    .field("id", id)
                    .field("name", format!("{id}.bmp"))
                    .field("label", label)
                    .field("type", "image")
                    .field("width", w)
                    .field("height", h)
                    .field("channels", channels)
                    .field("dtype", "uint8")
                    .field("mime", "image/bmp")
                    .field("pixelRetention", "metadata-only")
                    .field("pixelAvailable", false)
                    .into(),
            );
        }

        pub fn save_image_bgr(&mut self, id: &str, label: &str, w: usize, h: usize, bgr: Vec<u8>) {
            self.raster_outputs.push(SavedImage {
                id: id.into(),
                label: label.into(),
                width: w,
                height: h,
                channels: 3,
                pixels: bgr,
            });
        }
        pub fn save_image_gray(
            &mut self,
            id: &str,
            label: &str,
            w: usize,
            h: usize,
            gray: Vec<u8>,
        ) {
            self.raster_outputs.push(SavedImage {
                id: id.into(),
                label: label.into(),
                width: w,
                height: h,
                channels: 1,
                pixels: gray,
            });
        }

        pub(super) fn finish(mut self, ms: f64) -> Result<Vec<u8>, String> {
            if let Some(error) = self.error {
                return Err(error);
            }
            if !self.checks.is_empty() {
                let mut fields = match self.result {
                    Json::Object(fields) => fields,
                    value => BTreeMap::from([("value".to_owned(), value)]),
                };
                if let Some(Json::Array(mut checks)) = fields.remove("boundaryChecks") {
                    checks.append(&mut self.checks);
                    self.checks = checks;
                }
                fields.insert("boundaryChecks".into(), Json::Array(self.checks));
                self.result = Json::Object(fields);
            }
            let json = JsonBuilder::object()
                .field("result", self.result)
                .field("artifacts", self.artifacts)
                .field("structuredLayers", self.layers)
                .field("programMs", ms)
                .build();
            let mut output = Vec::new();
            push_blob(&mut output, json.as_bytes())?;
            push_number(&mut output, self.raster_outputs.len())?;
            for image in self.raster_outputs {
                push_blob(&mut output, image.id.as_bytes())?;
                push_blob(&mut output, image.label.as_bytes())?;
                push_number(&mut output, image.width)?;
                push_number(&mut output, image.height)?;
                push_number(&mut output, image.channels)?;
                push_blob(&mut output, &image.pixels)?;
            }
            Ok(output)
        }
    }

    fn push_number(output: &mut Vec<u8>, value: usize) -> Result<(), String> {
        let value = u32::try_from(value).map_err(|_| "Rust operator response field exceeds u32")?;
        output.extend_from_slice(&value.to_le_bytes());
        Ok(())
    }
    pub(super) fn push_blob(output: &mut Vec<u8>, bytes: &[u8]) -> Result<(), String> {
        push_number(output, bytes.len())?;
        output.extend_from_slice(bytes);
        Ok(())
    }

    fn grid_size(pixels: &[u8], w: usize, h: usize) -> usize {
        let size = w.checked_mul(h).expect("image dimensions overflow");
        assert_eq!(
            pixels.len(),
            size,
            "image dimensions and buffer length differ"
        );
        size
    }

    /// Separable [1, 4, 6, 4, 1] blur with replicated borders and one final rounding.
    pub fn gaussian_blur_5x5(gray: &[u8], w: usize, h: usize) -> Vec<u8> {
        let size = grid_size(gray, w, h);
        if size == 0 {
            return Vec::new();
        }
        let kernel = [1, 4, 6, 4, 1];
        let mut horizontal = vec![0u16; size];
        let left_end = w.min(2);
        let right_start = w.saturating_sub(2).max(left_end);
        for y in 0..h {
            let input = &gray[y * w..(y + 1) * w];
            let row = &mut horizontal[y * w..(y + 1) * w];
            for x in (0..left_end).chain(right_start..w) {
                row[x] = kernel
                    .iter()
                    .enumerate()
                    .map(|(k, weight)| weight * u16::from(input[(x + k).saturating_sub(2).min(w - 1)]))
                    .sum();
            }
            for x in left_end..right_start {
                row[x] = u16::from(input[x - 2])
                    + 4 * u16::from(input[x - 1])
                    + 6 * u16::from(input[x])
                    + 4 * u16::from(input[x + 1])
                    + u16::from(input[x + 2]);
            }
        }
        let mut output = vec![0; size];
        for y in 0..h {
            let rows = if y >= 2 && y + 2 < h {
                [y - 2, y - 1, y, y + 1, y + 2]
            } else {
                [0, 1, 2, 3, 4].map(|k| (y + k).saturating_sub(2).min(h - 1))
            };
            let [a, b, c, d, e] = rows.map(|row| &horizontal[row * w..(row + 1) * w]);
            let row = &mut output[y * w..(y + 1) * w];
            for x in 0..w {
                let total = a[x] + 4 * b[x] + 6 * c[x] + 4 * d[x] + e[x];
                row[x] = ((total + 128) >> 8) as u8;
            }
        }
        output
    }

    pub fn threshold_gt(gray: &[u8], level: u8) -> Vec<u8> {
        gray.iter()
            .map(|&value| if value > level { 255 } else { 0 })
            .collect()
    }

    pub fn otsu_threshold(gray: &[u8]) -> u8 {
        let mut counts = [0u64; 256];
        for &pixel in gray {
            counts[pixel as usize] += 1;
        }
        let sum: u64 = counts.iter().enumerate().map(|(i, n)| i as u64 * n).sum();
        let (mut low_count, mut low_sum, mut best, mut level) = (0u64, 0u64, 0.0, 0u8);
        for (i, n) in counts.into_iter().enumerate() {
            low_count += n;
            low_sum += n * i as u64;
            let high_count = gray.len() as u64 - low_count;
            if low_count == 0 || high_count == 0 {
                continue;
            }
            let delta =
                low_sum as f64 / low_count as f64 - (sum - low_sum) as f64 / high_count as f64;
            let variance = low_count as f64 * high_count as f64 * delta * delta;
            if variance > best {
                best = variance;
                level = i as u8;
            }
        }
        level
    }

    /// Rectangular binary morphology, with neutral border pixels for each pass.
    fn morph_horizontal(
        mask: &[u8],
        w: usize,
        kernel: usize,
        dilate: bool,
    ) -> Vec<u8> {
        let mut output = vec![0; mask.len()];
        let left = kernel / 2;
        let right = kernel - 1 - left;
        for (input, row) in mask.chunks_exact(w).zip(output.chunks_exact_mut(w)) {
            let sample = |x| usize::from(input[x] != 0);
            let mut count: usize = (0..=right.min(w - 1)).map(sample).sum();
            for (x, output) in row.iter_mut().enumerate() {
                let start = x.saturating_sub(left);
                let end = x.saturating_add(right).min(w - 1);
                let on = if dilate {
                    count != 0
                } else {
                    count == end - start + 1
                };
                *output = if on { 255 } else { 0 };
                if x >= left {
                    count -= sample(x - left);
                }
                if let Some(next) = x
                    .checked_add(right)
                    .and_then(|end| end.checked_add(1))
                    .filter(|&next| next < w)
                {
                    count += sample(next);
                }
            }
        }
        output
    }

    fn morph_vertical<Count>(mask: &[u8], w: usize, h: usize, kernel: usize, dilate: bool) -> Vec<u8>
    where
        Count: Copy + From<u8> + TryFrom<usize> + PartialEq
            + std::ops::AddAssign + std::ops::SubAssign,
    {
        let mut output = vec![0; mask.len()];
        let mut col_counts = vec![Count::from(0); w];
        let above = kernel / 2;
        let below = kernel - 1 - above;
        let (mut start, mut end) = (0, below.min(h - 1) + 1);
        let input_row = |y| &mask[y * w..(y + 1) * w];
        for y in 0..end {
            for (count, &pixel) in col_counts.iter_mut().zip(input_row(y)) {
                *count += Count::from(pixel & 1);
            }
        }
        for (y, row) in output.chunks_exact_mut(w).enumerate() {
            let required = Count::try_from(if dilate { 0 } else { end - start }).ok().unwrap();
            for (pixel, &count) in row.iter_mut().zip(&col_counts) {
                *pixel = if (count == required) ^ dilate { 255 } else { 0 };
            }
            if y >= above {
                for (count, &pixel) in col_counts.iter_mut().zip(input_row(start)) {
                    *count -= Count::from(pixel & 1);
                }
                start += 1;
            }
            if end < h {
                for (count, &pixel) in col_counts.iter_mut().zip(input_row(end)) {
                    *count += Count::from(pixel & 1);
                }
                end += 1;
            }
        }
        output
    }

    fn morph_rect(
        mask: &[u8],
        w: usize,
        h: usize,
        kw: usize,
        kh: usize,
        dilate_first: bool,
    ) -> Vec<u8> {
        if grid_size(mask, w, h) == 0 {
            return Vec::new();
        }
        assert!(
            kw > 0 && kh > 0,
            "morphology kernel dimensions must be positive"
        );
        let apply = |mask: &[u8], dilate| {
            let horizontal = morph_horizontal(mask, w, kw, dilate);
            // Wider counters keep oversized windows exact on very tall images.
            if h.min(kh) <= usize::from(u16::MAX) {
                morph_vertical::<u16>(&horizontal, w, h, kh, dilate)
            } else {
                morph_vertical::<usize>(&horizontal, w, h, kh, dilate)
            }
        };
        apply(&apply(mask, dilate_first), !dilate_first)
    }

    pub fn morph_close_rect(mask: &[u8], w: usize, h: usize, kw: usize, kh: usize) -> Vec<u8> {
        morph_rect(mask, w, h, kw, kh, true)
    }

    pub fn morph_open_rect(mask: &[u8], w: usize, h: usize, kw: usize, kh: usize) -> Vec<u8> {
        morph_rect(mask, w, h, kw, kh, false)
    }

    #[derive(Clone, Debug, PartialEq)]
    pub struct Component {
        pub id: u32,
        pub x: usize,
        pub y: usize,
        pub w: usize,
        pub h: usize,
        pub area: usize,
        pub cx: f64,
        pub cy: f64,
    }

    struct DisjointSet {
        parent: Vec<u32>,
        rank: Vec<u8>,
    }
    impl DisjointSet {
        fn new() -> Self {
            Self {
                parent: vec![0],
                rank: vec![0],
            }
        }
        fn insert(&mut self) -> u32 {
            let id = u32::try_from(self.parent.len()).expect("too many components");
            self.parent.push(id);
            self.rank.push(0);
            id
        }
        fn root(&mut self, mut id: u32) -> u32 {
            while self.parent[id as usize] != id {
                let next = self.parent[id as usize];
                self.parent[id as usize] = self.parent[next as usize];
                id = self.parent[id as usize];
            }
            id
        }
        fn join(&mut self, a: u32, b: u32) {
            let (mut a, mut b) = (self.root(a) as usize, self.root(b) as usize);
            if a == b {
                return;
            }
            if self.rank[a] < self.rank[b] {
                std::mem::swap(&mut a, &mut b);
            }
            self.parent[b] = a as u32;
            if self.rank[a] == self.rank[b] {
                self.rank[a] += 1;
            }
        }
    }

    /// Eight-connected foreground. Labels are compact and ordered by first pixel.
    pub fn connected_components(mask: &[u8], w: usize, h: usize) -> (Vec<u32>, Vec<Component>) {
        let size = grid_size(mask, w, h);
        let mut labels = vec![0u32; size];
        let mut groups = DisjointSet::new();
        for (index, &pixel) in mask.iter().enumerate() {
            if pixel == 0 {
                continue;
            }
            let (x, y) = (index % w, index / w);
            let mut adjacent = [0; 4];
            if x > 0 {
                adjacent[0] = labels[index - 1];
            }
            if y > 0 {
                adjacent[1] = labels[index - w];
                if x > 0 {
                    adjacent[2] = labels[index - w - 1];
                }
                if x + 1 < w {
                    adjacent[3] = labels[index - w + 1];
                }
            }
            let mut adjacent = adjacent.into_iter().filter(|&label| label != 0);
            let label = adjacent.next().unwrap_or_else(|| groups.insert());
            for other in adjacent {
                groups.join(label, other);
            }
            labels[index] = label;
        }
        let mut dense = vec![0u32; groups.parent.len()];
        let mut components: Vec<Component> = Vec::new();
        for (index, label) in labels.iter_mut().enumerate() {
            if *label == 0 {
                continue;
            }
            let (x, y) = (index % w, index / w);
            let id = &mut dense[groups.root(*label) as usize];
            if *id == 0 {
                *id = components.len() as u32 + 1;
                // w/h hold maximum coordinates until the final pass.
                components.push(Component {
                    id: *id,
                    x,
                    y,
                    w: x,
                    h: y,
                    area: 0,
                    cx: 0.0,
                    cy: 0.0,
                });
            }
            *label = *id;
            let c = &mut components[*id as usize - 1];
            c.x = c.x.min(x);
            c.y = c.y.min(y);
            c.w = c.w.max(x);
            c.h = c.h.max(y);
            c.area += 1;
            c.cx += x as f64;
            c.cy += y as f64;
        }
        for c in &mut components {
            c.w = c.w - c.x + 1;
            c.h = c.h - c.y + 1;
            c.cx /= c.area as f64;
            c.cy /= c.area as f64;
        }
        (labels, components)
    }

    /// Flood the four-connected background from the border, including other labels.
    pub fn fill_component_holes(labels: &[u32], comp_id: u32, w: usize, h: usize) -> Vec<u8> {
        let size = w.checked_mul(h).expect("image dimensions overflow");
        assert_eq!(
            labels.len(),
            size,
            "label dimensions and buffer length differ"
        );
        if size == 0 || comp_id == 0 {
            return vec![0; size];
        }
        let mut solid = vec![255; size];
        let mut queue = VecDeque::new();
        let enqueue = |index: usize, solid: &mut [u8], queue: &mut VecDeque<usize>| {
            if solid[index] != 0 && labels[index] != comp_id {
                solid[index] = 0;
                queue.push_back(index);
            }
        };
        for x in 0..w {
            enqueue(x, &mut solid, &mut queue);
            enqueue((h - 1) * w + x, &mut solid, &mut queue);
        }
        for y in 0..h {
            enqueue(y * w, &mut solid, &mut queue);
            enqueue(y * w + w - 1, &mut solid, &mut queue);
        }
        while let Some(index) = queue.pop_front() {
            let (x, y) = (index % w, index / w);
            if x > 0 {
                enqueue(index - 1, &mut solid, &mut queue);
            }
            if x + 1 < w {
                enqueue(index + 1, &mut solid, &mut queue);
            }
            if y > 0 {
                enqueue(index - w, &mut solid, &mut queue);
            }
            if y + 1 < h {
                enqueue(index + w, &mut solid, &mut queue);
            }
        }
        solid
    }

    // The lower envelope of squared-distance parabolas of finite input sites.
    fn squared_edt_line(
        input: &[f64],
        output: &mut [f64],
        sites: &mut Vec<usize>,
        cuts: &mut Vec<f64>,
    ) {
        sites.clear();
        cuts.clear();
        for (q, &value) in input.iter().enumerate().filter(|(_, v)| v.is_finite()) {
            let start = loop {
                let Some(&p) = sites.last() else {
                    break f64::NEG_INFINITY;
                };
                let delta = (q - p) as f64;
                let crossing = (value - input[p]) / (2.0 * delta) + (q as f64 + p as f64) / 2.0;
                if crossing > *cuts.last().unwrap() {
                    break crossing;
                }
                sites.pop();
                cuts.pop();
            };
            sites.push(q);
            cuts.push(start);
        }
        if sites.is_empty() {
            output.fill(f64::INFINITY);
            return;
        }
        let mut active = 0;
        for (x, value) in output.iter_mut().enumerate() {
            while active + 1 < sites.len() && cuts[active + 1] < x as f64 {
                active += 1;
            }
            let site = sites[active];
            let delta = x.abs_diff(site) as f64;
            *value = input[site] + delta * delta;
        }
    }

    /// Exact Euclidean distance to the nearest zero pixel. With no zero pixels,
    /// every distance is infinite. Both separable envelope passes are linear.
    pub fn distance_transform_l2(mask: &[u8], w: usize, h: usize) -> Vec<f32> {
        let size = grid_size(mask, w, h);
        if size == 0 {
            return Vec::new();
        }
        let extent = w.max(h);
        let mut rows = vec![0.0; size];
        let mut input = vec![0.0; extent];
        let mut output = vec![0.0; extent];
        let mut sites = Vec::with_capacity(extent);
        let mut cuts = Vec::with_capacity(extent);
        for (src, dst) in mask.chunks_exact(w).zip(rows.chunks_exact_mut(w)) {
            for (n, &pixel) in input.iter_mut().zip(src) {
                *n = if pixel == 0 { 0.0 } else { f64::INFINITY };
            }
            squared_edt_line(&input[..w], dst, &mut sites, &mut cuts);
        }
        let mut result = vec![0.0; size];
        for x in 0..w {
            for y in 0..h {
                input[y] = rows[y * w + x];
            }
            squared_edt_line(&input[..h], &mut output[..h], &mut sites, &mut cuts);
            for y in 0..h {
                result[y * w + x] = output[y].sqrt() as f32;
            }
        }
        result
    }

    pub fn median_f64(values: &mut [f64]) -> f64 {
        if values.is_empty() {
            return f64::NAN;
        }
        let middle = values.len() / 2;
        let even = values.len() % 2 == 0;
        let (lower, upper, _) = values.select_nth_unstable_by(middle, f64::total_cmp);
        if even {
            let low = *lower.iter().max_by(|a, b| a.total_cmp(b)).unwrap();
            low.midpoint(*upper)
        } else {
            *upper
        }
    }

    /// Moore-neighborhood trace of the outer contour of the first foreground
    /// component. Points are pixel centers, in traversal order, without a repeated
    /// closing point. Use a per-component mask to select a different contour.
    pub fn extract_boundary_points(
        mask: &[u8],
        w: usize,
        h: usize,
        stride: usize,
    ) -> Vec<(f64, f64)> {
        let size = grid_size(mask, w, h);
        let Some(first) = mask.iter().position(|&pixel| pixel != 0) else {
            return Vec::new();
        };
        let start = ((first % w) as isize, (first / w) as isize);
        let directions = [
            (-1, 0),
            (-1, -1),
            (0, -1),
            (1, -1),
            (1, 0),
            (1, 1),
            (0, 1),
            (-1, 1),
        ];
        let active = |x: isize, y: isize| {
            x >= 0
                && y >= 0
                && x < w as isize
                && y < h as isize
                && mask[y as usize * w + x as usize] != 0
        };
        let stride = stride.max(1);
        let mut points = vec![(start.0 as f64, start.1 as f64)];
        let mut current = start;
        let mut direction = 0;
        let mut first_step = None;
        for index in 0..size.saturating_mul(8) {
            let next = (0..8).map(|k| (direction + k) % 8).find(|&k| {
                let (dx, dy) = directions[k];
                active(current.0 + dx, current.1 + dy)
            });
            let Some(next) = next else {
                break;
            };
            let (dx, dy) = directions[next];
            let point = (current.0 + dx, current.1 + dy);
            if current == start && first_step == Some(point) {
                break;
            }
            if index == 0 {
                first_step = Some(point);
            }
            if index > 0 && index % stride == 0 {
                points.push((current.0 as f64, current.1 as f64));
            }
            let (bx, by) = directions[(next + 7) % 8];
            direction = directions
                .iter()
                .position(|&delta| delta == (bx - dx, by - dy))
                .unwrap();
            current = point;
        }
        points
    }

    pub fn tint_mask_bgr(bgr: &mut [u8], mask: &[u8], color: [u8; 3], alpha: f32) {
        assert_eq!(bgr.len() / 3, mask.len(), "mask and BGR dimensions differ");
        assert_eq!(bgr.len() % 3, 0, "incomplete BGR pixel");
        let alpha = alpha.clamp(0.0, 1.0);
        for (pixel, &value) in bgr.chunks_exact_mut(3).zip(mask) {
            if value != 0 {
                for (channel, tint) in pixel.iter_mut().zip(color) {
                    *channel = (f32::from(*channel) * (1.0 - alpha) + f32::from(tint) * alpha)
                        .round() as u8;
                }
            }
        }
    }

    pub fn draw_rect_bgr(
        bgr: &mut [u8],
        w: usize,
        h: usize,
        x: usize,
        y: usize,
        rw: usize,
        rh: usize,
        color: [u8; 3],
        thickness: usize,
    ) {
        assert_eq!(
            w.checked_mul(h).and_then(|size| size.checked_mul(3)),
            Some(bgr.len())
        );
        let x1 = x.saturating_add(rw);
        let y1 = y.saturating_add(rh);
        for yy in y..y1.min(h) {
            for xx in x..x1.min(w) {
                if yy - y < thickness
                    || y1 - 1 - yy < thickness
                    || xx - x < thickness
                    || x1 - 1 - xx < thickness
                {
                    let index = (yy * w + xx) * 3;
                    bgr[index..index + 3].copy_from_slice(&color);
                }
            }
        }
    }
}
pub use agentcv_prelude::*;
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bmp_round_trip_and_top_down_bgra() {
        let gray = [0, 64, 255, 34, 120, 205];
        let encoded = bmp_encode(3, 2, 1, &gray).unwrap();
        assert_eq!(read_u32(&encoded, 10).unwrap(), 1078);
        let decoded = bmp_decode(&encoded).unwrap();
        assert_eq!((decoded.w, decoded.h), (3, 2));
        assert_eq!(decoded.gray, gray);
        assert_eq!(decoded.bgr, gray.into_iter().flat_map(|g| [g; 3]).collect::<Vec<_>>());
        assert!(bmp_decode(&encoded[..encoded.len() - 1]).is_err());

        let mut top_down = encoded;
        top_down[22..26].copy_from_slice(&(-2i32).to_le_bytes());
        top_down[1078..1086].copy_from_slice(&[0, 64, 255, 0, 34, 120, 205, 0]);
        assert_eq!(bmp_decode(&top_down).unwrap().gray, gray);
        top_down[46..50].copy_from_slice(&255u32.to_le_bytes());
        assert_eq!(bmp_decode(&top_down).err().unwrap(), "BMP palette index out of range");
        top_down[1080] = 254;
        assert_eq!(bmp_decode(&top_down).unwrap().gray, [0, 64, 254, 34, 120, 205]);

        let color = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100, 110, 120];
        let mut encoded = bmp_encode(2, 2, 3, &color).unwrap();
        assert_eq!(bmp_decode(&encoded).unwrap().bgr, color);
        // Both rows already have an 8-byte stride, so switch to 32-bit
        // top-down storage and replace each row's padding with alpha bytes.
        encoded[22..26].copy_from_slice(&(-2i32).to_le_bytes());
        encoded[28..30].copy_from_slice(&32u16.to_le_bytes());
        encoded[54..].copy_from_slice(&[1, 2, 3, 255, 4, 5, 6, 0, 7, 8, 9, 123, 100, 110, 120, 99]);
        assert_eq!(bmp_decode(&encoded).unwrap().bgr, color);

        let mut palette = bmp_encode(1, 1, 1, &[4]).unwrap();
        palette[70..73].copy_from_slice(&[0, 0, 255]);
        let decoded = bmp_decode(&palette).unwrap();
        assert_eq!(decoded.bgr, [0, 0, 255]);
        assert_eq!(decoded.gray, [76]);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn sips_png_with_alpha() {
        let png = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=").unwrap();
        let decoded = decode(&png).unwrap();
        assert_eq!((decoded.w, decoded.h), (1, 1));
        assert_eq!(decoded.bgr.len(), 3);
    }

    #[cfg(unix)]
    fn request(code: &str) -> Value {
        let bmp = STANDARD.encode(bmp_encode(3, 2, 1, &[0, 32, 64, 96, 128, 255]).unwrap());
        json!({"language":"rust","code":code,"parameters":{"settings":{"min":50,"label":"混合🦀","enabled":true}},
            "images":[{"id":"capture","width":3,"height":2,"dataUrl":format!("data:image/bmp;base64,{bmp}")}],
            "sourceBinding":{"images":[{"imageId":"capture","width":3,"height":2}]},
            "runtimePlan":{"nodeId":"measure"}, "upstream":{"prior":{"artifact":{"data":{"count":4}}}}})
    }

    #[cfg(unix)]
    #[test]
    fn real_operator_compiles_caches_and_returns_memory_artifacts() {
        let _exclusive = crate::memory_resources::TEST_LOCK.lock().unwrap();
        let code = format!(
            "// {}\n{}",
            unique_id(),
            r##"
use std::collections::BTreeMap;

fn run(ctx: &mut Context) -> Result<(), String> {
    let _: BTreeMap<String, usize> = BTreeMap::new();
    let cutoff = ctx.param_usize("settings.min", 0);
    let count = ctx.image.gray.iter().filter(|&&value| value as usize > cutoff).count();
    let prior = ctx.upstream.path("prior.artifact.data.count").and_then(Json::as_i64).unwrap();
    assert_eq!(ctx.images.len(), 2);
    assert_eq!(ctx.images[1].gray_at(2, 1), 255);
    assert_eq!(ctx.image.sample_bilinear(0.5, 0.5), 64.0);
    assert!(ctx.param_bool("settings.enabled", false));
    assert_eq!(Json::parse(r#""\ud83e\udd80""#)?.as_str(), Some("🦀"));
    let result = JsonBuilder::object()
        .field("count", count)
        .field("nested", JsonBuilder::object().field("label", ctx.param_str("settings.label", "")))
        .raw("values", "[1,2,{\"passed\":true}]")?
        .build();
    ctx.set_result_json(&result);
    ctx.add_boundary_check("cutoff", "PASS", &count.to_string(), &prior.to_string());
    ctx.save_json_artifact("metrics", "parameters", &result);
    ctx.save_layers_json("geometry", r#"[{"id":"center","imageId":"capture","objects":[{"id":"note","type":"note","geometry":{"points":[{"x":1,"y":1}],"text":"Center"}}]}]"#);
    if ctx.render_diagnostics {
        ctx.save_image_gray("preview", "Rust preview", ctx.image.width, ctx.image.height, ctx.image.gray.to_vec());
    }
    Ok(())
}
"##
        );
        let compiled = compile_only(&code).unwrap();
        assert_eq!(compiled["cached"], false);
        assert!(Path::new(compiled["dylibPath"].as_str().unwrap()).is_file());
        let cached = compile_only(&code).unwrap();
        assert_eq!(cached["sha256"], compiled["sha256"]);
        assert_eq!(cached["compileMs"].as_f64(), Some(0.0));
        assert_eq!(cached["cached"], true);
        let mut input = request(&code);
        let mut second = input["images"][0].clone();
        second["id"] = json!("second");
        input["images"].as_array_mut().unwrap().push(second);
        let run = execute(&input).unwrap();
        assert_eq!(run["status"], "SUCCEEDED", "{run}");
        assert_eq!(run["backend"], "rust-dylib");
        assert_eq!(run["timing"]["native"]["compileMs"].as_f64(), Some(0.0));
        assert_eq!(run["result"]["count"], 4);
        assert_eq!(run["result"]["nested"]["label"], "混合🦀");
        assert_eq!(run["result"]["boundaryChecks"][0]["threshold"], 4);
        assert_eq!(run["structuredLayers"][0]["stepId"], "measure#1");
        let artifact = &run["artifacts"][2];
        assert!(artifact["dataUrl"]
            .as_str()
            .unwrap()
            .starts_with("agentcv-memory://"));
        let bytes = crate::memory_resources::read(&artifact["memoryRef"]).unwrap();
        assert_eq!(bmp_decode(&bytes).unwrap().gray, [0, 32, 64, 96, 128, 255]);
        input["artifactMode"] = json!("inspection");
        assert_eq!(
            execute(&input).unwrap()["artifacts"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        input["procedureValueCapture"] = json!("full");
        assert_eq!(
            execute(&input).unwrap()["artifacts"]
                .as_array()
                .unwrap()
                .len(),
            3
        );
    }

    #[cfg(unix)]
    #[test]
    fn rustc_syntax_diagnostics_and_panics_are_reported() {
        let error = compile_only(
            "fn run(_: &mut Context) -> Result<(), String> {\n    let x = ;\n    Ok(())\n}",
        )
        .unwrap_err();
        assert!(error.contains("operator.rs:2:"), "{error}");
        assert!(
            error.contains("let x = ;") && !error.contains("wrapper.rs"),
            "{error}"
        );
        let input = request(
            r#"fn run(_: &mut Context) -> Result<(), String> { panic!("diagnostic panic") }"#,
        );
        let run = execute(&input).unwrap();
        assert_eq!(run["status"], "FAILED");
        assert_eq!(run["execution"]["status"], "FAULT");
        assert_eq!(run["error"], "Rust operator panicked: diagnostic panic");
    }

    #[cfg(unix)]
    #[test]
    fn real_unweld_analysis_classification_parity_and_benchmark() {
        let _memory = crate::memory_resources::TEST_LOCK.lock().unwrap();
        let _originals = crate::original_resources::TEST_LOCK.lock().unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../Lid-Pkg-分類結果.agentcv");
        let manifest_path = fixture.join("manifest.agentcv.json");
        let manifest_bytes = fs::read(&manifest_path)
            .unwrap_or_else(|error| panic!("{}: {error}", manifest_path.display()));
        let manifest: Value = serde_json::from_slice(&manifest_bytes).unwrap();
        let project = &manifest["project"];
        let scheme = &project["purposeScheme"];
        let node = scheme["operatorGraph"]["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["id"] == "unweld_analysis")
            .unwrap();
        assert_eq!(node["language"], "rust");
        let expected_outputs = node["expected_outputs"].as_array().unwrap();
        let images = project["images"].as_array().unwrap();
        assert_eq!(images.len(), 33);

        let history = project["algorithmRuns"].as_array().unwrap();
        let python_runs: Vec<_> = history
            .iter()
            .filter(|run| {
                run["schemeNodeId"] == "unweld_analysis"
                    && run["language"] == "python"
                    && run["status"] == "SUCCEEDED"
            })
            .collect();
        let python_inspections: HashMap<_, _> = python_runs
            .iter()
            .filter(|run| run["artifactMode"] == "inspection")
            .map(|&run| (run["source"]["imageId"].as_str().unwrap(), run))
            .collect();
        assert_eq!(python_inspections.len(), images.len());
        let shared_preprocess: HashMap<_, _> = history
            .iter()
            .filter(|run| {
                run["schemeNodeId"] == "shared_preprocess" && run["status"] == "SUCCEEDED"
            })
            .map(|run| {
                (
                    run["source"]["imageId"].as_str().unwrap(),
                    &run["result"]["shared_data"],
                )
            })
            .collect();

        // A harmless per-run source comment forces a cold compile without deleting the shared cache.
        let code = format!(
            "{}\n// benchmark {}\n",
            node["code"].as_str().unwrap(),
            unique_id()
        );
        let cold = compile(&code).unwrap();
        assert!(!cold.cached);
        eprintln!("unweld_analysis cold compile {:.2} ms", cold.ms);
        let _loaded = load(&cold).unwrap();

        let modes = ["inspection", "inline"];
        let mut total = [Vec::new(), Vec::new()];
        let mut program = [Vec::new(), Vec::new()];
        let mut mismatches = Vec::new();
        let mut faults = Vec::new();
        let mut matched = [0, 0];
        for (image_index, image) in images.iter().enumerate() {
            let id = image["id"].as_str().unwrap();
            let name = image["name"].as_str().unwrap();
            let capture = &image["dataURL"];
            let path = fixture.join(capture["$asset"].as_str().unwrap());
            let bmp = fs::read(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
            assert_eq!(&bmp[..2], b"BM", "{name}");
            assert_eq!(
                u16::from_le_bytes(bmp[28..30].try_into().unwrap()),
                8,
                "{name}"
            );
            // The fixture palette is identity grayscale, so shared_preprocess preserves its pixels.
            assert!(
                bmp[54..1078]
                    .chunks_exact(4)
                    .enumerate()
                    .all(|(index, entry)| entry[..3] == [index as u8; 3]),
                "{name}"
            );
            assert_eq!(capture["sha256"], image["contentSha256"], "{name}");
            let source = json!({
                "imageId":id, "imageSha256":image["sha256"], "contentSha256":capture["sha256"],
                "width":image["width"], "height":image["height"]
            });
            let python = python_inspections[id];
            assert_eq!(
                python["source"]["contentSha256"], capture["sha256"],
                "{name}"
            );
            assert_eq!(python["execution"]["status"], "COMPLETED", "{name}");
            assert_eq!(image["expected"]["provenance"]["type"], "human", "{name}");
            assert_eq!(
                image["expected"]["provenance"]["status"], "confirmed",
                "{name}"
            );
            let human_unwelded = match image["expected"]["categoryIds"][0].as_str().unwrap() {
                "UNWELDED" => true,
                "GOOD" | "SKEW" => false,
                category => panic!("{name}: unexpected label {category}"),
            };
            let baseline = &python["result"];
            assert_eq!(baseline["classificationReady"], true, "{name}");
            assert_eq!(baseline["unweldedSupported"], human_unwelded, "{name}");
            assert_eq!(baseline["weldedSupported"], !human_unwelded, "{name}");

            let mut original = json!({
                "id":id, "name":name, "width":image["width"], "height":image["height"], "source":source
            });
            let scope = format!("unweld-fixture-{id}");
            let input = crate::original_resources::capture(&original, bmp.clone()).unwrap();
            original["runtimeInput"] = input.reference;
            let gray = crate::memory_resources::retain(
                &scope,
                "shared_preprocess",
                "shared_gray",
                "image/bmp",
                bmp,
            )
            .unwrap();
            let upstream = json!({
                "shared_gray": {"nodeId":"shared_preprocess","artifact":{
                    "id":"shared_gray", "type":"image", "sha256":gray["sha256"], "memoryRef":gray
                }},
                "shared_data": {"nodeId":"shared_preprocess","artifact":{
                    "id":"shared_data", "type":"json", "data":shared_preprocess[id]
                }}
            });
            let mut request = json!({
                "language":"rust", "code":code, "parameters":node["parameters"],
                "justification":node["justification"], "documentation":node["documentation"],
                "images":[original], "sourceBinding":{"images":[source]},
                "upstream":upstream, "runtimeSessionId":scope,
                "runtimePlan":{"nodeId":"unweld_analysis"}
            });
            for (index, mode) in modes.into_iter().enumerate() {
                request["artifactMode"] = json!(mode);
                let run = execute(&request).unwrap();
                if run["status"] != "SUCCEEDED" || run["execution"]["status"] != "COMPLETED" {
                    faults.push(format!("{mode} {name}: {}", run["error"]));
                    continue;
                }
                assert_eq!(run["timing"]["native"]["compileMs"].as_f64(), Some(0.0));
                total[index].push(run["timing"]["native"]["totalMs"].as_f64().unwrap());
                program[index].push(run["timing"]["programMs"].as_f64().unwrap());
                let result = &run["result"];
                if [
                    "valid",
                    "classificationReady",
                    "status",
                    "unweldedSupported",
                    "weldedSupported",
                ]
                .iter()
                .all(|&key| result[key] == baseline[key])
                {
                    matched[index] += 1;
                } else {
                    mismatches.push(format!(
                        "{mode} {name}: expected {}, got {result}",
                        baseline["status"]
                    ));
                }

                let audit =
                    crate::output_contract::audit(&run, expected_outputs, scheme, &upstream);
                assert_eq!(audit["valid"], true, "{name}: {audit}");
                assert_eq!(audit["checked"], 3, "{name}");
                let artifacts = run["artifacts"].as_array().unwrap();
                let artifact = |id: &str| {
                    artifacts
                        .iter()
                        .find(|artifact| artifact["id"] == id)
                        .unwrap()
                };
                assert_eq!(&artifact("unweld_data")["data"], result);
                assert!(result["boundaryChecks"].is_array());
                for (id, channels) in [("unweld_output", 1), ("unweld_overlay", 3)] {
                    let diagnostic = artifact(id);
                    assert_eq!(diagnostic["width"], image["width"], "{mode} {name} {id}");
                    assert_eq!(diagnostic["height"], image["height"], "{mode} {name} {id}");
                    assert_eq!(diagnostic["channels"], channels, "{mode} {name} {id}");
                    if mode == "inspection" {
                        assert_eq!(diagnostic["pixelRetention"], "metadata-only");
                        assert_eq!(diagnostic["pixelAvailable"], false);
                        assert_eq!(diagnostic["source"], request["sourceBinding"]);
                        for key in ["memoryRef", "sha256", "bytes", "hostBytesVerified"] {
                            assert!(diagnostic.get(key).is_none(), "{name} {id}: {key}");
                        }
                    } else {
                        let bmp = crate::memory_resources::read(&diagnostic["memoryRef"]).unwrap();
                        assert_eq!(&bmp[..2], b"BM");
                    }
                }
                let layer = &run["structuredLayers"][0];
                assert_eq!(layer["id"], "lid-weld-outer");
                assert_eq!(layer["imageId"], id);
                assert_eq!(layer["sourceId"], id);
                assert_eq!(
                    layer["stepId"],
                    run["procedureTrace"]["nodes"][0]["instanceId"]
                );
                let contour = &layer["objects"][0];
                assert_eq!(contour["type"], "polyline");
                assert_eq!(contour["coordinateSpace"]["imageId"], id);
                let points = contour["geometry"]["points"].as_array().unwrap();
                assert!(
                    points.len() > 2 && points.first() == points.last(),
                    "{name}"
                );
            }
            if image_index == 0 {
                request["artifactMode"] = json!("inspection");
                request["previewMaxDimension"] = json!(1024);
                let preview = execute(&request).unwrap();
                assert_eq!(preview["status"], "SUCCEEDED", "{name}: {}", preview["error"]);
                let artifacts = preview["artifacts"].as_array().unwrap();
                for (id, channels) in [("unweld_output", 1), ("unweld_overlay", 3)] {
                    let artifact = artifacts.iter().find(|a| a["id"] == id).unwrap();
                    assert_eq!(artifact["channels"], channels);
                    let bmp = crate::memory_resources::read(&artifact["memoryRef"]).unwrap();
                    assert_eq!(&bmp[..2], b"BM");
                }
            }
        }

        assert!(faults.is_empty(), "native faults: {}", faults.join("\n"));
        assert!(
            mismatches.is_empty(),
            "classification mismatches: {}",
            mismatches.join("\n")
        );
        for (index, mode) in modes.into_iter().enumerate() {
            assert_eq!(matched[index], images.len(), "{mode}");
            eprintln!(
                "unweld_analysis {mode}: {}/{} classification matches, 0 mismatches, 0 faults",
                matched[index],
                images.len()
            );
            for (label, samples) in [
                ("execute", &mut total[index]),
                ("operator", &mut program[index]),
            ] {
                samples.sort_by(f64::total_cmp);
                let mean = samples.iter().sum::<f64>() / samples.len() as f64;
                eprintln!("Rust {mode} {label} warm (n={}) ms: mean {mean:.2}, p50 {:.2}, min {:.2}, max {:.2}",
                    samples.len(), samples[samples.len() / 2], samples[0], samples[samples.len() - 1]);
            }
            let recorded: Vec<_> = python_runs
                .iter()
                .filter(|run| run["artifactMode"] == mode)
                .map(|run| run["durationMs"].as_f64().unwrap())
                .collect();
            let python_mean = recorded.iter().sum::<f64>() / recorded.len() as f64;
            eprintln!(
                "Recorded Python {mode} runtime mean: {python_mean:.2} ms (n={})",
                recorded.len()
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn compiled_blur_and_morphology_match_naive_edge_cases() {
        let code = r#"
fn naive_blur(gray: &[u8], w: usize, h: usize) -> Vec<u8> {
    let weights = [1, 4, 6, 4, 1];
    let mut output = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let mut sum = 0u32;
            for (dy, wy) in weights.into_iter().enumerate() {
                for (dx, wx) in weights.into_iter().enumerate() {
                    let py = (y as isize + dy as isize - 2).clamp(0, h as isize - 1) as usize;
                    let px = (x as isize + dx as isize - 2).clamp(0, w as isize - 1) as usize;
                    sum += u32::from(gray[py * w + px]) * wx * wy;
                }
            }
            output.push(((sum + 128) >> 8) as u8);
        }
    }
    output
}

fn naive_morph(mask: &[u8], w: usize, h: usize, kw: usize, kh: usize, dilate: bool) -> Vec<u8> {
    let mut output = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let mut on = !dilate;
            for dy in 0..kh {
                for dx in 0..kw {
                    let sy = y as isize + dy as isize - (kh / 2) as isize;
                    let sx = x as isize + dx as isize - (kw / 2) as isize;
                    if (0..h as isize).contains(&sy) && (0..w as isize).contains(&sx) {
                        let sample = mask[sy as usize * w + sx as usize] != 0;
                        on = if dilate { on || sample } else { on && sample };
                    }
                }
            }
            output.push(if on { 255 } else { 0 });
        }
    }
    output
}

fn run(_: &mut Context) -> Result<(), String> {
    for (w, h) in [(0, 3), (3, 0), (1, 1), (1, 17), (19, 1), (2, 4), (3, 3), (19, 17)] {
        let gray: Vec<_> = (0..w * h).map(|i| (i * i * 13 + i * 59 + 127) as u8).collect();
        for pixels in [&gray[..], &vec![255; w * h][..]] {
            assert_eq!(gaussian_blur_5x5(pixels, w, h), naive_blur(pixels, w, h), "blur {w}x{h}");
        }
        for mask in [
            gray.iter().map(|&g| if g > 25 { g } else { 0 }).collect::<Vec<_>>(),
            gray.iter().map(|&g| if g > 225 { g } else { 0 }).collect(),
            vec![255; w * h],
        ] {
            for (kw, kh) in [(1, 1), (2, 2), (3, 5), (4, 2), (1, 21), (23, 1), (23, 21)] {
                let closed = naive_morph(&naive_morph(&mask, w, h, kw, kh, true), w, h, kw, kh, false);
                let opened = naive_morph(&naive_morph(&mask, w, h, kw, kh, false), w, h, kw, kh, true);
                assert_eq!(morph_close_rect(&mask, w, h, kw, kh), closed, "close {w}x{h}, {kw}x{kh}");
                assert_eq!(morph_open_rect(&mask, w, h, kw, kh), opened, "open {w}x{h}, {kw}x{kh}");
            }
        }
    }
    let h = usize::from(u16::MAX) + 2;
    let tall = vec![255; h];
    assert_eq!(morph_close_rect(&tall, 1, h, 1, h), tall);
    assert_eq!(morph_open_rect(&tall, 1, h, 1, h), tall);
    Ok(())
}
"#;
        let run = execute(&request(code)).unwrap();
        assert_eq!(run["status"], "SUCCEEDED", "{run}");
    }

    #[cfg(unix)]
    #[test]
    fn compiled_prelude_cv_primitives_match_known_and_brute_force_results() {
        let code = r#"
fn run(_: &mut Context) -> Result<(), String> {
    let ring = [255,255,255,255,0,255,255,255,255];
    let (labels, comps) = connected_components(&ring, 3, 3);
    assert_eq!(comps, [Component { id: 1, x: 0, y: 0, w: 3, h: 3, area: 8, cx: 1.0, cy: 1.0 }]);
    assert_eq!(fill_component_holes(&labels, 1, 3, 3), vec![255; 9]);
    assert_eq!(morph_close_rect(&ring, 3, 3, 3, 3), vec![255; 9]);
    assert_eq!(morph_open_rect(&[0,0,0,0,255,0,0,0,0], 3, 3, 3, 3), vec![0; 9]);
    let (labels, comps) = connected_components(&[1,0,0,1], 2, 2);
    assert_eq!((labels, comps[0].area), (vec![1,0,0,1], 2));
    assert_eq!(extract_boundary_points(&ring, 3, 3, 1),
        [(0.,0.),(1.,0.),(2.,0.),(2.,1.),(2.,2.),(1.,2.),(0.,2.),(0.,1.)]);
    assert_eq!(extract_boundary_points(&ring, 3, 3, 2), [(0.,0.),(2.,0.),(2.,2.),(0.,2.)]);
    assert_eq!(median_f64(&mut [10., 2., 7., 4.]), 5.5);
    assert_eq!(median_f64(&mut [10., 2., 7.]), 7.0);
    assert!(median_f64(&mut []).is_nan());
    for bits in 0..512 {
        let mask: Vec<u8> = (0..9).map(|i| ((bits >> i) & 1) as u8).collect();
        let distances = distance_transform_l2(&mask, 3, 3);
        for (i, distance) in distances.iter().enumerate() {
            let expected = (0usize..9).filter(|&j| mask[j] == 0).map(|j| {
                let (dx, dy) = ((i % 3).abs_diff(j % 3), (i / 3).abs_diff(j / 3));
                ((dx * dx + dy * dy) as f32).sqrt()
            }).fold(f32::INFINITY, f32::min);
            assert_eq!(*distance, expected, "EDT for mask {bits}, pixel {i}");
        }
    }
    assert_eq!(gaussian_blur_5x5(&[17; 9], 3, 3), vec![17; 9]);
    assert_eq!(threshold_gt(&[17, 18], 17), [0, 255]);
    assert_eq!(otsu_threshold(&[1, 1, 100, 100]), 1);
    let mut bgr = vec![0; 27];
    draw_rect_bgr(&mut bgr, 3, 3, 0, 0, 3, 3, [2, 10, 30], 1);
    tint_mask_bgr(&mut bgr, &ring, [10, 20, 40], 0.5);
    assert_eq!(&bgr[..3], &[6, 15, 35]);
    assert_eq!(&bgr[12..15], &[0, 0, 0]);
    Ok(())
}
"#;
        let run = execute(&request(code)).unwrap();
        assert_eq!(run["status"], "SUCCEEDED", "{run}");
    }
}
