// Project-local issue metadata and small, user-triggered canvas snapshots.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

static IO: Mutex<()> = Mutex::new(());

fn folder(project: &str) -> Result<PathBuf, String> {
    let path = Path::new(project)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if path.is_dir() && path.join("manifest.agentcv.json").is_file() {
        Ok(path.join("issue-groups"))
    } else if path.is_file() {
        let mut name = path.into_os_string();
        name.push(".issue-groups");
        Ok(PathBuf::from(name))
    } else {
        Err("找不到问题组所属项目".into())
    }
}

fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

fn check_dir(dir: &Path) -> Result<(), String> {
    if dir.is_symlink() {
        return Err("问题组目录不能是符号链接".into());
    }
    Ok(())
}

fn read_book(dir: &Path) -> Result<Option<Value>, String> {
    check_dir(dir)?;
    let path = dir.join("groups.json");
    if path.is_symlink() {
        return Err("问题组文件不能是符号链接".into());
    }
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| e.to_string()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

#[tauri::command]
pub fn read_issue_book(project: String) -> Result<Option<Value>, String> {
    read_book(&folder(&project)?)
}

fn preview_ids(book: &Value) -> Result<HashSet<&str>, String> {
    let draft = book["draft"].as_array().ok_or("缺少选图列表")?;
    let groups = book["groups"].as_array().ok_or("缺少问题组")?;
    let cases = draft.iter().chain(
        groups
            .iter()
            .flat_map(|g| g["cases"].as_array().into_iter().flatten()),
    );
    let mut ids = HashSet::new();
    for entry in cases {
        for moment in [entry, &entry["review"]["after"]] {
            if moment["hasPreview"] == true {
                ids.insert(
                    moment["id"]
                        .as_str()
                        .filter(|id| valid_id(id))
                        .ok_or("无效的快照编号")?,
                );
            }
        }
    }
    Ok(ids)
}

fn save_book(
    dir: &Path,
    previous: u64,
    book: Value,
    previews: HashMap<String, String>,
) -> Result<(), String> {
    let _guard = IO.lock().map_err(|e| e.to_string())?;
    let current = read_book(dir)?;
    if current
        .as_ref()
        .and_then(|v| v["revision"].as_u64())
        .unwrap_or(0)
        != previous
    {
        return Err("磁盘上的问题组已有新版本，请重新打开项目后再编辑".into());
    }
    if book["schema"] != "agentcv-issue-groups-1"
        || book["revision"].as_u64().is_none_or(|rev| rev <= previous)
    {
        return Err("问题组版本无效".into());
    }
    let keep = preview_ids(&book)?;
    let old_ids = current
        .as_ref()
        .map(preview_ids)
        .transpose()?
        .unwrap_or_default();
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for (id, data) in previews {
        if !valid_id(&id) || !keep.contains(id.as_str()) {
            return Err("快照引用无效".into());
        }
        let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
        if bytes.len() > 512 * 1024 || !bytes.starts_with(&[0xff, 0xd8]) {
            return Err("快照 JPEG 无效".into());
        }
        crate::workspace::atomic_write(&dir.join(format!("{id}.jpg")), &bytes)?;
    }
    crate::workspace::atomic_write(
        &dir.join("groups.json"),
        &serde_json::to_vec(&book).map_err(|e| e.to_string())?,
    )?;
    // Only retire snapshots previously owned by the committed metadata.
    for id in old_ids.difference(&keep) {
        let _ = fs::remove_file(dir.join(format!("{id}.jpg")));
    }
    Ok(())
}

#[tauri::command]
pub async fn save_issue_book(
    project: String,
    previous: u64,
    book: Value,
    previews: HashMap<String, String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_book(&folder(&project)?, previous, book, previews)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn read_issue_preview(project: String, id: String) -> Result<String, String> {
    let dir = folder(&project)?;
    check_dir(&dir)?;
    if !valid_id(&id) {
        return Err("快照编号无效".into());
    }
    let file = dir.join(format!("{id}.jpg"));
    if file.is_symlink() || fs::metadata(&file).map_err(|e| e.to_string())?.len() > 512 * 1024 {
        return Err("快照文件无效".into());
    }
    Ok(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(fs::read(file).map_err(|e| e.to_string())?)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mark_submit_reopen_and_discard_keep_only_owned_previews() {
        let dir = std::env::temp_dir().join(format!("agentcv-issue-test-{}", std::process::id()));
        let id = "e9bd87be-c09c-457f-929d-62ea9b08753e";
        let p = dir.join("issue-groups");
        let row = json!({"id":id,"hasPreview":true});
        let state = |rev, draft, groups| json!({"schema":"agentcv-issue-groups-1","revision":rev,"draft":draft,"groups":groups});
        assert!(read_book(&p).unwrap().is_none());
        let first = state(1, json!([row]), json!([]));
        assert!(save_book(
            &p,
            0,
            first.clone(),
            HashMap::from([(id.into(), STANDARD.encode([0xff, 0xd8, 0xff, 0xd9]))])
        )
        .is_ok());
        assert_eq!(read_book(&p).unwrap(), Some(first));
        let after = "05317717-ecaa-47df-8b09-f02b71d6282b";
        let mut reviewed = row.clone();
        reviewed["review"] = json!({"after":{"id":after,"hasPreview":true}});
        let second = state(2, json!([]), json!([{"cases":[reviewed]}]));
        assert!(save_book(&p, 0, second.clone(), HashMap::new()).is_err());
        let previews = HashMap::from([(after.into(), STANDARD.encode([0xff, 0xd8, 0xff, 0xd9]))]);
        save_book(&p, 1, second, previews).unwrap();
        assert!(p.join(format!("{id}.jpg")).is_file());
        assert!(p.join(format!("{after}.jpg")).is_file());
        fs::write(p.join("user.jpg"), b"own").unwrap();
        save_book(&p, 2, state(3, json!([]), json!([])), HashMap::new()).unwrap();
        assert!(!p.join(format!("{id}.jpg")).exists());
        assert!(!p.join(format!("{after}.jpg")).exists());
        assert!(p.join("user.jpg").is_file());
        fs::remove_dir_all(dir).unwrap();
    }
}
