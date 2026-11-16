//! Portable release exports reuse the actual workspace asset/record closure.
//! An integrity manifest detects later byte changes; it is not a signature.
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{fs,path::Path};
use tauri::Manager;
fn collect(root:&Path,dir:&Path,rows:&mut Vec<Value>)->Result<(),String>{
 for entry in fs::read_dir(dir).map_err(|e|e.to_string())?{let entry=entry.map_err(|e|e.to_string())?;if entry.file_name()==".DS_Store"{continue;}let path=entry.path();let meta=fs::symlink_metadata(&path).map_err(|e|e.to_string())?;
  if meta.file_type().is_symlink(){return Err("發布包不能包含符號連結".into());}if meta.is_dir(){collect(root,&path,rows)?;}else if meta.is_file(){let relative=path.strip_prefix(root).map_err(|_|"發布資產路徑無效")?.to_string_lossy().replace('\\',"/");if relative=="release-integrity.json"{continue;}if rows.len()>100000{return Err("發布包檔案過多".into());}let bytes=fs::read(&path).map_err(|e|e.to_string())?;rows.push(json!({"path":relative,"sha256":format!("{:x}",Sha256::digest(&bytes)),"size":bytes.len()}));}
 }Ok(())
}
pub(crate) fn verify(root:&Path)->Result<Value,String>{
 let path=root.join("release-integrity.json");let meta=fs::symlink_metadata(&path).map_err(|_|"發布包缺少完整性清單")?;if !meta.is_file()||meta.file_type().is_symlink()||meta.len()>32*1024*1024{return Err("發布包完整性清單格式無效".into());}
 let manifest:Value=serde_json::from_slice(&fs::read(path).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;if manifest["schema"]!="agentcv-release-integrity-1"{return Err("不支援的發布完整性清單".into());}
 let mut actual=Vec::new();collect(root,root,&mut actual)?;actual.sort_by(|a,b|a["path"].as_str().cmp(&b["path"].as_str()));if manifest["files"]!=json!(actual){return Err("發布包內容已改變或檔案缺失，未沿用原發布身份".into());}Ok(json!({"releaseId":manifest["releaseId"],"files":actual.len(),"status":"VERIFIED"}))
}
pub(crate) fn export(root:&Path,request:&Value)->Result<Value,String>{
 let project=&request["project"];let release_id=request["releaseId"].as_str().ok_or("缺少發布版本")?;let release=project["releaseWorkspace"]["releases"].as_array().and_then(|a|a.iter().find(|r|r["id"]==release_id)).ok_or("專案缺少指定發布")?;
 if release["status"]!="PUBLISHED"||release["actor"]!="human"||project["releasePackage"]["releaseId"]!=release_id{return Err("只能匯出已核對的軟體發布".into());}
 if root.exists(){return Err("發布包目錄已存在；不覆寫既有資料".into());}fs::create_dir(root).map_err(|e|e.to_string())?;
 let result=(||{
  crate::workspace::write_workspace(root,&serde_json::to_string(project).map_err(|e|e.to_string())?)?;
  crate::workspace::atomic_write(&root.join("environment.json"),&serde_json::to_vec_pretty(&release["payload"]["environment"]).map_err(|e|e.to_string())?)?;
  let requirements=release["payload"]["environment"]["packages"].as_array().map(|p|p.iter().filter_map(|p|Some(format!("{}=={}",p["name"].as_str()?,p["version"].as_str()?))).collect::<Vec<_>>().join("\n")).unwrap_or_default();crate::workspace::atomic_write(&root.join("requirements.lock.txt"),requirements.as_bytes())?;
  crate::workspace::atomic_write(&root.join("如何使用.txt"),"這是已發布的 AgentCV 軟體方案與驗收資料。\n用相容版本的桌面程式開啟此 .agentcv 文件包。\n原圖、模型、固定參考與驗收記錄已按內容雜湊封裝。\n先核對 environment.json 的執行環境並重跑固定基準，再登記部署位置與設備約定。\n此包不包含作業系統與 Python 解譯器；環境版本需由目標主機實際核對。\n軟體發布不表示相機、PLC、致動與現場效果已通過。\n".as_bytes())?;
  let mut rows=Vec::new();collect(root,root,&mut rows)?;rows.sort_by(|a,b|a["path"].as_str().cmp(&b["path"].as_str()));let manifest=json!({"schema":"agentcv-release-integrity-1","releaseId":release_id,"files":rows,"scope":"Byte integrity only; not a digital signature or industrial acceptance."});crate::workspace::atomic_write(&root.join("release-integrity.json"),&serde_json::to_vec_pretty(&manifest).map_err(|e|e.to_string())?)?;
  let receipt=verify(root)?;Ok(json!({"path":root.to_string_lossy(),"verification":receipt}))
 })();
 if result.is_err(){let _=fs::rename(root,root.with_extension("incomplete"));}result
}
#[tauri::command]
pub async fn export_release_package(app:tauri::AppHandle,request:Value)->Result<Option<Value>,String>{
 let Some(folder)=rfd::AsyncFileDialog::new().set_title("選擇發布包的保存位置；會建立新文件包").pick_folder().await else{return Ok(None)};
 let id=request["releaseId"].as_str().ok_or("缺少發布版本")?;if id.len()>200||!id.chars().all(|c|c.is_ascii_alphanumeric()||c=='-'){return Err("發布識別無效".into());}
 let root=folder.path().join(format!("AgentCV-發布-{id}.agentcv"));let _=app.path().app_data_dir().map_err(|e|e.to_string())?;tauri::async_runtime::spawn_blocking(move||export(&root,&request)).await.map_err(|e|e.to_string())?.map(Some)
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn exported_package_retains_assets_and_detects_changed_files(){let base=std::env::temp_dir().join(format!("agentcv-release-export-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));let release=json!({"id":"release-one","actor":"human","status":"PUBLISHED","payload":{"environment":{"python":"3.13","packages":[{"name":"numpy","version":"2.0"}]}}});let project=json!({"schema":"agentcv-workspace-0.9","images":[],"resourceAssets":[{"dataURL":"data:application/octet-stream;base64,YWJj"}],"releaseWorkspace":{"releases":[release]},"releasePackage":{"releaseId":"release-one"}});let request=json!({"project":project,"releaseId":"release-one"});export(&base,&request).unwrap();assert_eq!(verify(&base).unwrap()["status"],"VERIFIED");let reloaded=crate::workspace::read_workspace(&base).unwrap();assert!(reloaded.contains("YWJj"));assert!(export(&base,&request).is_err());fs::write(base.join("requirements.lock.txt"),b"different").unwrap();assert!(verify(&base).is_err());fs::remove_dir_all(base).unwrap();}
}
