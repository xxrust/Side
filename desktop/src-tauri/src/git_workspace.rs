//! Lightweight content-addressed JSON revision history (`revisions/`).
//! Stores compact semantic manifests referencing workspace CAS `assets/` directly,
//! without embedded bare Git repositories, Git LFS duplication, or external CLI spawns.
#[cfg(test)]
use crate::workspace::read_workspace;
use crate::workspace::{
    atomic_write, read_workspace_lazy_manifest, write_workspace_no_gc,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const REVISIONS_DIR: &str = "revisions";
const INDEX_FILE: &str = "index.json";
const INDEX_SCHEMA: &str = "agentcv-revisions-1";
const MAX_MANIFEST: usize = 220 * 1024 * 1024;
const MAX_STREAM_ASSET: u64 = 64 * 1024 * 1024 * 1024;
const MAX_REVISIONS: usize = 500;

static HISTORY_LOCK: Mutex<()> = Mutex::new(());
static SERIAL: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionEntry {
    pub commit: String,
    pub created_at: String,
    pub message: String,
    pub kind: String,
    pub run_id: Option<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionReceipt {
    pub commit: String,
    pub created: bool,
    pub message: String,
    pub kind: String,
    pub run_id: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RevisionIndex {
    schema: String,
    entries: Vec<VersionEntry>,
}

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Result<Self, String> {
        let base = std::env::temp_dir();
        for _ in 0..100 {
            let p = base.join(format!(
                "agentcv-rev-{}-{}",
                std::process::id(),
                SERIAL.fetch_add(1, Ordering::Relaxed)
            ));
            match std::fs::create_dir(&p) {
                Ok(()) => return Ok(Self(p)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(_) => return Err("无法建立版本暂存目录".into()),
            }
        }
        Err("无法建立唯一的版本暂存目录".into())
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn project_root(path: &str) -> Result<PathBuf, String> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err("请先将项目保存至独立的项目目录".into());
    }
    let root = p.canonicalize().map_err(|_| "找不到项目目录")?;
    if !root.is_dir() {
        return Err("项目路径不是目录".into());
    }
    Ok(root)
}

fn valid_hash(h: &str) -> bool {
    (h.len() == 40 || h.len() == 64)
        && h.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn now_iso8601() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    // Convert Unix epoch seconds to UTC ISO-8601 (YYYY-MM-DDTHH:MM:SSZ) without external crate.
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}Z")
}

#[derive(Clone)]
struct AssetRecord {
    path: String,
    sha: String,
    size: u64,
}

fn asset_records(value: &Value, records: &mut BTreeMap<String, AssetRecord>) -> Result<(), String> {
    match value {
        Value::Array(rows) => {
            for row in rows {
                asset_records(row, records)?
            }
        }
        Value::Object(object) => {
            if let Some(path) = object.get("$asset").and_then(Value::as_str) {
                if object.contains_key("packedIn") {
                    let physical = crate::inspection_files::asset_pack::container(value)?
                        .ok_or("版本容器定位缺失")?;
                    return asset_records(physical, records);
                }
                let file = path.strip_prefix("assets/").ok_or("版本资产路径不安全")?;
                let (sha, ext) = file.split_once('.').ok_or("版本资产路径不安全")?;
                if sha.len() != 64
                    || !sha
                        .bytes()
                        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
                    || ext.is_empty()
                    || ext.len() > 10
                    || !ext
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
                {
                    return Err("版本资产路径不安全".into());
                }
                let size = object
                    .get("size")
                    .and_then(Value::as_u64)
                    .ok_or("版本资产缺少大小")?;
                if size > MAX_STREAM_ASSET
                    || object.get("sha256").and_then(Value::as_str) != Some(sha)
                {
                    return Err("版本资产身份不符或过大".into());
                }
                let record = AssetRecord {
                    path: path.into(),
                    sha: sha.into(),
                    size,
                };
                if let Some(previous) = records.get(path) {
                    if previous.sha != record.sha || previous.size != record.size {
                        return Err("同一资产引用互相矛盾".into());
                    }
                }
                records.insert(path.into(), record);
                if records.len() > 100_000 {
                    return Err("版本资产数量过多".into());
                }
            } else {
                for row in object.values() {
                    asset_records(row, records)?
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn manifest_value(file: &Path) -> Result<Value, String> {
    let meta = std::fs::symlink_metadata(file).map_err(|_| "找不到项目清单")?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > MAX_MANIFEST as u64 {
        return Err("项目清单不安全或过大".into());
    }
    let value: Value = serde_json::from_slice(&std::fs::read(file).map_err(|_| "无法读取项目清单")?)
        .map_err(|_| "项目清单格式错误")?;
    if value.get("schema").and_then(Value::as_str) != Some("agentcv-workspace-1")
        || !value.get("project").is_some_and(Value::is_object)
    {
        return Err("项目清单格式不支持".into());
    }
    Ok(value)
}

fn manifest_records(root: &Path) -> Result<BTreeMap<String, AssetRecord>, String> {
    let value = manifest_value(&root.join("manifest.agentcv.json"))?;
    let mut records = BTreeMap::new();
    asset_records(&value, &mut records)?;
    Ok(records)
}

fn asset_path(root: &Path, record: &AssetRecord) -> Result<PathBuf, String> {
    let assets = root.join("assets");
    let folder = std::fs::symlink_metadata(&assets)
        .map_err(|_| format!("缺少资产目录：{}", record.path))?;
    if !folder.is_dir() || folder.file_type().is_symlink() {
        return Err("资产目录不安全".into());
    }
    let path = root.join(&record.path);
    let meta = std::fs::symlink_metadata(&path)
        .map_err(|_| format!("缺少原件：{}", record.path))?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() != record.size {
        return Err(format!("资产大小或型态不符：{}", record.path));
    }
    Ok(path)
}

fn verify_asset(root: &Path, record: &AssetRecord) -> Result<(), String> {
    let path = asset_path(root, record)?;
    let mut file = std::fs::File::open(path).map_err(|_| "无法核对资产")?;
    let mut sha = Sha256::new();
    let mut count = 0u64;
    let mut buf = [0u8; 256 * 1024];
    loop {
        let size = file.read(&mut buf).map_err(|_| "读取资产失败")?;
        if size == 0 {
            break;
        }
        count += size as u64;
        if count > record.size {
            return Err(format!("资产大小已变更：{}", record.path));
        }
        sha.update(&buf[..size]);
    }
    if count != record.size || format!("{:x}", sha.finalize()) != record.sha {
        return Err(format!("资产 SHA-256 不符：{}", record.path));
    }
    Ok(())
}

pub(crate) fn validate_snapshot_files(root: &Path) -> Result<(), String> {
    let value = manifest_value(&root.join("manifest.agentcv.json"))?;
    let mut records = BTreeMap::new();
    asset_records(&value, &mut records)?;
    for record in records.values() {
        verify_asset(root, record)?;
    }
    crate::workspace::validate_packed_closure(root, &value)
}

fn revisions_dir(root: &Path) -> Result<PathBuf, String> {
    let dir = root.join(REVISIONS_DIR);
    if dir.exists() {
        let meta = std::fs::symlink_metadata(&dir).map_err(|_| "无法读取版本目录")?;
        if !meta.is_dir() || meta.file_type().is_symlink() {
            return Err("版本目录不安全".into());
        }
    }
    Ok(dir)
}

fn read_index(root: &Path) -> Result<RevisionIndex, String> {
    let dir = revisions_dir(root)?;
    let path = dir.join(INDEX_FILE);
    if !path.exists() {
        return Ok(RevisionIndex {
            schema: INDEX_SCHEMA.into(),
            entries: vec![],
        });
    }
    let meta = std::fs::symlink_metadata(&path).map_err(|_| "无法读取版本索引")?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > 16 * 1024 * 1024 {
        return Err("版本索引不安全或过大".into());
    }
    let index: RevisionIndex =
        serde_json::from_slice(&std::fs::read(&path).map_err(|_| "无法读取版本索引")?)
            .map_err(|_| "版本索引格式错误")?;
    if index.schema != INDEX_SCHEMA {
        return Err("版本索引格式不受支持".into());
    }
    for entry in &index.entries {
        if !valid_hash(&entry.commit) {
            return Err("版本索引含无效识别".into());
        }
    }
    Ok(index)
}

fn write_index(root: &Path, index: &RevisionIndex) -> Result<(), String> {
    let dir = revisions_dir(root)?;
    std::fs::create_dir_all(&dir).map_err(|_| "无法建立版本目录")?;
    let bytes = serde_json::to_vec_pretty(index).map_err(|_| "无法序列化版本索引")?;
    atomic_write(&dir.join(INDEX_FILE), &bytes)
}

fn revision_manifest_path(root: &Path, commit: &str) -> Result<PathBuf, String> {
    if !valid_hash(commit) {
        return Err("版本识别无效".into());
    }
    let dir = revisions_dir(root)?;
    let path = dir.join(format!("{commit}.json"));
    if path.exists() {
        let meta = std::fs::symlink_metadata(&path).map_err(|_| "无法读取版本快照")?;
        if !meta.is_file() || meta.file_type().is_symlink() {
            return Err("版本快照不安全".into());
        }
    }
    Ok(path)
}

/// Collect physical `assets/<sha>.<ext>` paths referenced by all saved revisions
/// so workspace Asset GC never deletes assets needed by historical snapshots.
pub(crate) fn collect_revision_assets(
    root: &Path,
    live_paths: &mut BTreeSet<String>,
) -> Result<(), String> {
    let dir = revisions_dir(root)?;
    if !dir.exists() {
        return Ok(());
    }
    let index = read_index(root)?;
    for entry in &index.entries {
        let path = revision_manifest_path(root, &entry.commit)?;
        if !path.is_file() {
            continue;
        }
        let value = manifest_value(&path)?;
        let mut records = BTreeMap::new();
        asset_records(&value, &mut records)?;
        for rel in records.keys() {
            live_paths.insert(rel.clone());
        }
    }
    Ok(())
}

/// Authorize reading an asset that belongs to any saved revision snapshot in `revisions/`.
pub(crate) fn revisions_own_asset(root: &Path, asset: &Value) -> Result<bool, String> {
    if asset.get("$asset").is_none() {
        return Ok(false);
    }
    let dir = revisions_dir(root)?;
    if !dir.exists() {
        return Ok(false);
    }
    let target = crate::inspection_files::asset_pack::key(asset);
    let index = read_index(root)?;
    for entry in &index.entries {
        let path = revision_manifest_path(root, &entry.commit)?;
        if !path.is_file() {
            continue;
        }
        let value = manifest_value(&path)?;
        if contains_descriptor_key(&value, &target) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn contains_descriptor_key(value: &Value, target: &str) -> bool {
    if value.get("$asset").is_some()
        && crate::inspection_files::asset_pack::key(value) == target
    {
        return true;
    }
    match value {
        Value::Array(items) => items.iter().any(|item| contains_descriptor_key(item, target)),
        Value::Object(items) => items
            .values()
            .any(|item| contains_descriptor_key(item, target)),
        _ => false,
    }
}

fn validate_kind(kind: &str, run_id: Option<&str>) -> Result<(), String> {
    if !["trial", "checkpoint"].contains(&kind) {
        return Err("不支持的历史用途".into());
    }
    if kind == "trial" && run_id.is_none() {
        return Err("试算快照需要唯一的实算识别".into());
    }
    if let Some(id) = run_id {
        if id.is_empty() || id.len() > 200 || id.chars().any(char::is_control) {
            return Err("实算识别无效".into());
        }
    }
    Ok(())
}

fn prepare_snapshot(root: &Path, work: &Path, content: &str) -> Result<(), String> {
    std::fs::create_dir_all(work).map_err(|_| "无法建立版本快照")?;
    write_workspace_no_gc(work, content)?;
    for record in manifest_records(work)?.values() {
        if !work.join(&record.path).exists() {
            verify_asset(root, record)?;
            std::fs::copy(asset_path(root, record)?, work.join(&record.path))
                .map_err(|_| "复制引用资产失败")?;
        }
        verify_asset(work, record)?;
    }
    Ok(())
}

fn ensure_asset_in_root(source_root: &Path, dest_root: &Path, record: &AssetRecord) -> Result<(), String> {
    let src = asset_path(source_root, record)?;
    let dst_dir = dest_root.join("assets");
    if std::fs::symlink_metadata(&dst_dir)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Err("资产目录不能是符号链接".into());
    }
    std::fs::create_dir_all(&dst_dir).map_err(|_| "无法建立资产目录")?;
    let dst = dest_root.join(&record.path);
    if std::fs::symlink_metadata(&dst)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Err("资产不能是符号链接".into());
    }
    if dst.exists() {
        verify_asset(dest_root, record)?;
        return Ok(());
    }
    let bytes = std::fs::read(&src).map_err(|_| "无法读取资产")?;
    atomic_write(&dst, &bytes)?;
    verify_asset(dest_root, record)
}

fn version_create_kind(
    path: &str,
    content: &str,
    message: &str,
    kind: &str,
    run_id: Option<&str>,
) -> Result<VersionReceipt, String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
    validate_kind(kind, run_id)?;
    let msg = message.trim();
    if msg.is_empty() || msg.chars().count() > 160 || msg.chars().any(char::is_control) {
        return Err("请填写 160 字以内的单行说明".into());
    }
    let root = project_root(path)?;
    validate_snapshot_files(&root)?;

    let scratch = Scratch::new()?;
    let work = scratch.0.join("snapshot");
    prepare_snapshot(&root, &work, content)?;
    validate_snapshot_files(&work)?;

    let manifest_bytes =
        std::fs::read(work.join("manifest.agentcv.json")).map_err(|_| "无法读取快照清单")?;
    let commit = format!("{:x}", Sha256::digest(&manifest_bytes));

    let mut index = read_index(&root)?;
    if kind == "trial" {
        if let Some(id) = run_id {
            if let Some(existing) = index.entries.iter().find(|e| e.run_id.as_deref() == Some(id)) {
                if existing.commit != commit {
                    return Err("同一试算识别对应不同快照，未覆写或重复提交".into());
                }
                return Ok(VersionReceipt {
                    commit: existing.commit.clone(),
                    created: false,
                    message: msg.into(),
                    kind: kind.into(),
                    run_id: Some(id.into()),
                });
            }
        }
    } else if index.entries.first().is_some_and(|head| head.commit == commit) {
        return Ok(VersionReceipt {
            commit,
            created: false,
            message: msg.into(),
            kind: kind.into(),
            run_id: run_id.map(String::from),
        });
    }

    // Ensure every asset referenced by this snapshot exists in root/assets/ (deduplicated CAS).
    for record in manifest_records(&work)?.values() {
        ensure_asset_in_root(&work, &root, record)?;
    }

    let rev_dir = revisions_dir(&root)?;
    std::fs::create_dir_all(&rev_dir).map_err(|_| "无法建立版本目录")?;
    let rev_file = revision_manifest_path(&root, &commit)?;
    if !rev_file.exists() {
        atomic_write(&rev_file, &manifest_bytes)?;
    }

    index.schema = INDEX_SCHEMA.into();
    index.entries.insert(
        0,
        VersionEntry {
            commit: commit.clone(),
            created_at: now_iso8601(),
            message: msg.into(),
            kind: kind.into(),
            run_id: run_id.map(String::from),
            tags: vec![],
        },
    );
    if index.entries.len() > MAX_REVISIONS {
        index.entries.truncate(MAX_REVISIONS);
    }
    write_index(&root, &index)?;

    Ok(VersionReceipt {
        commit,
        created: true,
        message: msg.into(),
        kind: kind.into(),
        run_id: run_id.map(String::from),
    })
}

fn version_list(path: &str) -> Result<Vec<VersionEntry>, String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
    let root = project_root(path)?;
    Ok(read_index(&root)?.entries)
}

fn load_revision_manifest(root: &Path, commit: &str) -> Result<Value, String> {
    if !valid_hash(commit) {
        return Err("版本识别无效".into());
    }
    let index = read_index(root)?;
    if !index.entries.iter().any(|e| e.commit == commit) {
        return Err("此提交不属于项目历史".into());
    }
    let path = revision_manifest_path(root, commit)?;
    let value = manifest_value(&path)?;
    let mut records = BTreeMap::new();
    asset_records(&value, &mut records)?;
    for record in records.values() {
        verify_asset(root, record)?;
    }
    crate::workspace::validate_packed_closure(root, &value)?;
    Ok(value)
}

fn version_read_lazy(path: &str, commit: &str) -> Result<String, String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
    let root = project_root(path)?;
    let manifest = load_revision_manifest(&root, commit)?;
    read_workspace_lazy_manifest(&root, manifest)
}

#[cfg(test)]
fn version_read(path: &str, commit: &str) -> Result<String, String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
    let root = project_root(path)?;
    let manifest = load_revision_manifest(&root, commit)?;
    let temp = Scratch::new()?;
    std::fs::create_dir_all(temp.0.join("assets")).map_err(|_| "无法建立还原目录")?;
    let mut records = BTreeMap::new();
    asset_records(&manifest, &mut records)?;
    for record in records.values() {
        ensure_asset_in_root(&root, &temp.0, record)?;
    }
    let bytes = serde_json::to_vec(&manifest).map_err(|_| "无法写入还原清单")?;
    atomic_write(&temp.0.join("manifest.agentcv.json"), &bytes)?;
    read_workspace(&temp.0).map_err(|e| format!("历史原件已核对，但目前互动式载入有限制：{e}"))
}

fn set_tag(path: &str, commit: &str, tag: &str, enabled: bool) -> Result<(), String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
    if tag != "adopted" {
        return Err("目前仅支持人工采用标记，验证通过不可自行推定".into());
    }
    if !valid_hash(commit) {
        return Err("版本识别无效".into());
    }
    let root = project_root(path)?;
    let mut index = read_index(&root)?;
    let entry = index
        .entries
        .iter_mut()
        .find(|e| e.commit == commit)
        .ok_or("此提交不属于项目历史")?;
    if enabled {
        if !entry.tags.iter().any(|t| t == tag) {
            entry.tags.push(tag.into());
        }
    } else {
        entry.tags.retain(|t| t != tag);
    }
    write_index(&root, &index)
}

fn prepare_empty_destination(destination: &Path) -> Result<PathBuf, String> {
    if !destination.is_absolute() {
        return Err("目标目录必须是绝对路径".into());
    }
    if destination.exists() {
        let meta = std::fs::symlink_metadata(destination).map_err(|_| "无法读取目标目录")?;
        if !meta.is_dir() || meta.file_type().is_symlink() {
            return Err("目标路径必须是真实目录".into());
        }
        if std::fs::read_dir(destination)
            .map_err(|_| "无法读取目标目录")?
            .next()
            .is_some()
        {
            return Err("目标目录必须为空".into());
        }
    } else {
        std::fs::create_dir_all(destination).map_err(|_| "无法建立目标目录")?;
    }
    destination.canonicalize().map_err(|_| "无法定位目标目录".into())
}

fn copy_project_with_revisions(
    source_history: &Path,
    current_snapshot: &Path,
    destination: &Path,
) -> Result<Value, String> {
    validate_snapshot_files(current_snapshot)?;
    let dest = prepare_empty_destination(destination)?;
    let mut assets = manifest_records(current_snapshot)?;
    for record in assets.values() {
        ensure_asset_in_root(current_snapshot, &dest, record)?;
    }
    let manifest_bytes =
        std::fs::read(current_snapshot.join("manifest.agentcv.json")).map_err(|_| "无法读取清单")?;
    atomic_write(&dest.join("manifest.agentcv.json"), &manifest_bytes)?;

    let ontology_src = current_snapshot.join("ontology.md");
    if ontology_src.is_file() {
        let md = std::fs::read(&ontology_src).map_err(|_| "无法读取本体文档")?;
        atomic_write(&dest.join("ontology.md"), &md)?;
    }

    let mut commits = 0usize;
    let index = read_index(source_history)?;
    if !index.entries.is_empty() {
        let dest_rev = dest.join(REVISIONS_DIR);
        std::fs::create_dir_all(&dest_rev).map_err(|_| "无法建立目标版本目录")?;
        for entry in &index.entries {
            let rev_src = revision_manifest_path(source_history, &entry.commit)?;
            let value = manifest_value(&rev_src)?;
            let mut rev_records = BTreeMap::new();
            asset_records(&value, &mut rev_records)?;
            for (k, record) in rev_records {
                verify_asset(source_history, &record)?;
                ensure_asset_in_root(source_history, &dest, &record)?;
                assets.entry(k).or_insert(record);
            }
            crate::workspace::validate_packed_closure(source_history, &value)?;
            let bytes = std::fs::read(&rev_src).map_err(|_| "无法读取历史快照")?;
            atomic_write(&dest_rev.join(format!("{}.json", entry.commit)), &bytes)?;
            commits += 1;
        }
        write_index(&dest, &index)?;
    }

    Ok(json!({
        "source": source_history.to_string_lossy(),
        "destination": dest.to_string_lossy(),
        "path": dest.to_string_lossy(),
        "commits": commits,
        "assets": assets.len(),
    }))
}

pub(crate) fn export_project(source: &Path, destination: &Path) -> Result<Value, String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
    let src = project_root(&source.to_string_lossy())?;
    copy_project_with_revisions(&src, &src, destination)
}

pub(crate) fn import_project(source: &Path, destination: &Path) -> Result<Value, String> {
    export_project(source, destination)
}

fn attach_history(source: &Path, target: &Path) -> Result<Value, String> {
    let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
    let src_index = read_index(source)?;
    if src_index.entries.is_empty() {
        return Ok(json!({"attached": false, "commits": 0}));
    }
    let mut dst_index = read_index(target)?;
    let existing: BTreeSet<String> = dst_index.entries.iter().map(|e| e.commit.clone()).collect();
    let dest_rev = target.join(REVISIONS_DIR);
    std::fs::create_dir_all(&dest_rev).map_err(|_| "无法建立目标版本目录")?;
    let mut copied = 0usize;
    for entry in src_index.entries {
        let rev_src = revision_manifest_path(source, &entry.commit)?;
        let value = manifest_value(&rev_src)?;
        let mut records = BTreeMap::new();
        asset_records(&value, &mut records)?;
        for record in records.values() {
            verify_asset(source, record)?;
            ensure_asset_in_root(source, target, record)?;
        }
        let rev_dst = dest_rev.join(format!("{}.json", entry.commit));
        if !rev_dst.exists() {
            let bytes = std::fs::read(&rev_src).map_err(|_| "无法读取来源版本")?;
            atomic_write(&rev_dst, &bytes)?;
        }
        if !existing.contains(&entry.commit) {
            dst_index.entries.push(entry);
            copied += 1;
        }
    }
    dst_index.schema = INDEX_SCHEMA.into();
    write_index(target, &dst_index)?;
    Ok(json!({"attached": true, "commits": copied}))
}

#[tauri::command]
pub async fn create_solution_version(
    project_path: String,
    content: String,
    message: String,
    kind: Option<String>,
    run_id: Option<String>,
) -> Result<VersionReceipt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        version_create_kind(
            &project_path,
            &content,
            &message,
            kind.as_deref().unwrap_or("checkpoint"),
            run_id.as_deref(),
        )
    })
    .await
    .map_err(|_| "历史服务执行失败")?
}

#[tauri::command]
pub async fn list_solution_versions(project_path: String) -> Result<Vec<VersionEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || version_list(&project_path))
        .await
        .map_err(|_| "历史服务执行失败")?
}

#[tauri::command]
pub async fn read_solution_version(project_path: String, commit: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || version_read_lazy(&project_path, &commit))
        .await
        .map_err(|_| "历史服务执行失败")?
}

#[tauri::command]
pub async fn set_solution_tag(
    project_path: String,
    commit: String,
    tag: String,
    enabled: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || set_tag(&project_path, &commit, &tag, enabled))
        .await
        .map_err(|_| "标记服务失败")?
}

#[tauri::command]
pub async fn pending_history_count(project_path: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = project_root(&project_path)?;
        Ok(0)
    })
    .await
    .map_err(|_| "历史服务失败")?
}

#[tauri::command]
pub async fn retry_pending_history(project_path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = project_root(&project_path)?;
        Ok(json!({"saved": [], "failed": [], "remaining": 0}))
    })
    .await
    .map_err(|_| "历史重试服务失败")?
}

#[tauri::command]
pub async fn ensure_history_workspace(
    app: tauri::AppHandle,
    content: String,
    project_id: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let id = project_id.unwrap_or_else(|| {
            format!(
                "project-{}-{}",
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos(),
                SERIAL.fetch_add(1, Ordering::Relaxed)
            )
        });
        if id.is_empty()
            || id.len() > 120
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err("本地历史项目识别无效".into());
        }
        let root = app
            .path()
            .app_data_dir()
            .map_err(|_| "找不到本地历史目录")?
            .join("solution-history")
            .join(&id);
        std::fs::create_dir_all(&root).map_err(|_| "无法建立本地历史项目")?;
        if !root.join("manifest.agentcv.json").exists() {
            crate::workspace::write_workspace(&root, &content)?;
        }
        Ok(json!({"path": root.to_string_lossy(), "projectId": id}))
    })
    .await
    .map_err(|_| "本地历史服务失败")?
}

#[tauri::command]
pub async fn attach_solution_history(
    source_path: String,
    project_path: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        attach_history(&project_root(&source_path)?, &project_root(&project_path)?)
    })
    .await
    .map_err(|_| "附加历史服务失败")?
}

#[tauri::command]
pub async fn export_solution_project(
    project_path: String,
    content: String,
    destination: Option<String>,
) -> Result<Option<Value>, String> {
    let destination = if let Some(path) = destination {
        path
    } else {
        let Some(folder) = rfd::AsyncFileDialog::new()
            .set_title("完整导出：选择空的目标文件夹")
            .pick_folder()
            .await
        else {
            return Ok(None);
        };
        folder.path().to_string_lossy().into()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = HISTORY_LOCK.lock().map_err(|_| "历史服务忙碌")?;
        let source = project_root(&project_path)?;
        let scratch = Scratch::new()?;
        let snapshot = scratch.0.join("current");
        prepare_snapshot(&source, &snapshot, &content)?;
        let receipt = copy_project_with_revisions(&source, &snapshot, Path::new(&destination))?;
        Ok(Some(receipt))
    })
    .await
    .map_err(|_| "完整导出服务失败")?
}

#[tauri::command]
pub async fn import_solution_project(
    source_path: Option<String>,
    destination: Option<String>,
) -> Result<Option<Value>, String> {
    let source = if let Some(path) = source_path {
        path
    } else {
        let Some(folder) = rfd::AsyncFileDialog::new()
            .set_title("选择 AgentCV 项目来源文件夹")
            .pick_folder()
            .await
        else {
            return Ok(None);
        };
        folder.path().to_string_lossy().into()
    };
    let target = if let Some(path) = destination {
        path
    } else {
        let Some(folder) = rfd::AsyncFileDialog::new()
            .set_title("选择空的导入目标文件夹")
            .pick_folder()
            .await
        else {
            return Ok(None);
        };
        folder.path().to_string_lossy().into()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut receipt = import_project(Path::new(&source), Path::new(&target))?;
        match crate::workspace::read_workspace_lazy(Path::new(&target)) {
            Ok(content) => receipt["content"] = Value::String(content),
            Err(error) => {
                receipt["loadError"] =
                    Value::String(format!("项目已完整导入，但目前互动式载入有限制：{error}"))
            }
        }
        Ok(Some(receipt))
    })
    .await
    .map_err(|_| "完整导入服务失败")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::write_workspace;

    fn temp() -> Scratch {
        Scratch::new().unwrap()
    }

    fn content(name: &str) -> String {
        json!({
            "schema": "agentcv-workspace-0.9",
            "images": [{"id": "im", "name": name, "dataURL": "data:image/png;base64,aGVsbG8="}],
            "workflow": {"checks": [{"id": "check", "min": 3}], "relations": []},
            "algorithmRuns": [],
            "canvasRelations": [],
            "visualInquiry": {"boards": []}
        })
        .to_string()
    }

    #[test]
    fn full_project_versions_roundtrip_and_repeat_is_noop() {
        let t = temp();
        let p = t.0.join("project");
        std::fs::create_dir(&p).unwrap();
        let original = content("第一图");
        write_workspace(&p, &original).unwrap();
        let path = p.to_str().unwrap();
        assert!(version_list(path).unwrap().is_empty());

        let first = version_create_kind(path, &original, "建立方案", "checkpoint", None).unwrap();
        assert!(first.created);
        assert!(!p.join(".agentcv-history.git").exists());
        assert!(p.join("revisions/index.json").is_file());

        let decoded: Value = serde_json::from_str(&version_read(path, &first.commit).unwrap()).unwrap();
        assert_eq!(decoded, serde_json::from_str::<Value>(&original).unwrap());

        let again = version_create_kind(path, &original, "相同内容", "checkpoint", None).unwrap();
        assert!(!again.created);
        assert_eq!(again.commit, first.commit);

        let next = content("第二图");
        let second = version_create_kind(path, &next, "修改名称", "checkpoint", None).unwrap();
        assert!(second.created);
        assert_ne!(second.commit, first.commit);

        let history = version_list(path).unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].message, "修改名称");
        assert_eq!(history[1].message, "建立方案");
        assert_eq!(
            serde_json::from_str::<Value>(&version_read(path, &second.commit).unwrap()).unwrap(),
            serde_json::from_str::<Value>(&next).unwrap()
        );
        // Creating and reading versions does not overwrite the current project.
        assert_eq!(
            serde_json::from_str::<Value>(&read_workspace(&p).unwrap()).unwrap(),
            serde_json::from_str::<Value>(&original).unwrap()
        );
        assert!(version_read(path, &"a".repeat(64)).is_err());
        assert!(version_read(path, "../HEAD").is_err());
    }

    #[test]
    fn trial_idempotency_tags_and_export_import_roundtrip() {
        let t = temp();
        let p = t.0.join("project");
        std::fs::create_dir(&p).unwrap();
        let original = content("试算一");
        write_workspace(&p, &original).unwrap();
        let path = p.to_str().unwrap();

        let trial = version_create_kind(path, &original, "试算记录", "trial", Some("run-1")).unwrap();
        assert!(trial.created);
        let repeat = version_create_kind(path, &original, "试算记录", "trial", Some("run-1")).unwrap();
        assert!(!repeat.created);
        assert_eq!(repeat.commit, trial.commit);

        let altered = content("试算二");
        assert!(version_create_kind(path, &altered, "冲突", "trial", Some("run-1")).is_err());

        set_tag(path, &trial.commit, "adopted", true).unwrap();
        assert_eq!(version_list(path).unwrap()[0].tags, vec!["adopted"]);
        assert!(set_tag(path, &trial.commit, "unknown", true).is_err());

        let exported = t.0.join("exported");
        let receipt = export_project(&p, &exported).unwrap();
        assert_eq!(receipt["commits"], 1);
        assert!(!exported.join(".agentcv-history.git").exists());

        let imported = t.0.join("imported");
        import_project(&exported, &imported).unwrap();
        let imported_list = version_list(imported.to_str().unwrap()).unwrap();
        assert_eq!(imported_list.len(), 1);
        assert_eq!(imported_list[0].tags, vec!["adopted"]);
        assert!(version_read_lazy(imported.to_str().unwrap(), &trial.commit).is_ok());
    }

    #[test]
    fn corrupt_asset_is_rejected_without_creating_revision() {
        let t = temp();
        let p = t.0.join("project");
        std::fs::create_dir(&p).unwrap();
        let original = content("valid");
        write_workspace(&p, &original).unwrap();
        let manifest: Value =
            serde_json::from_slice(&std::fs::read(p.join("manifest.agentcv.json")).unwrap()).unwrap();
        let asset = manifest["project"]["images"][0]["dataURL"]["$asset"]
            .as_str()
            .unwrap();
        std::fs::write(p.join(asset), b"corrupted").unwrap();
        assert!(version_create_kind(p.to_str().unwrap(), &original, "bad", "checkpoint", None).is_err());
        assert!(!p.join("revisions").exists());
    }
}
