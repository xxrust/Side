//! Local, content-addressed engineering experience. Records remain historical;
//! reading this library never changes a project, label or acceptance decision.
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{fs,path::{Path,PathBuf}};
use tauri::Manager;
const MAX:usize=2*1024*1024;
fn digest(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn directories(root:&Path)->Result<PathBuf,String>{
 fs::create_dir_all(root).map_err(|e|e.to_string())?;
 if fs::symlink_metadata(root).map_err(|e|e.to_string())?.file_type().is_symlink(){return Err("經驗庫不能是符號連結".into());}
 let root=root.canonicalize().map_err(|e|e.to_string())?;
 for name in ["entries","blobs"]{let dir=root.join(name);fs::create_dir_all(&dir).map_err(|e|e.to_string())?;if fs::symlink_metadata(&dir).map_err(|e|e.to_string())?.file_type().is_symlink(){return Err("經驗庫目錄不能是符號連結".into());}}
 Ok(root)
}
fn identifier(id:&str)->Result<&str,String>{let hash=id.strip_prefix("experience-").ok_or("經驗識別無效")?;if hash.len()!=64||!hash.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase()){return Err("經驗識別無效".into());}Ok(hash)}
fn read(path:&Path)->Result<Vec<u8>,String>{let metadata=fs::symlink_metadata(path).map_err(|e|e.to_string())?;if !metadata.is_file()||metadata.file_type().is_symlink()||metadata.len()>MAX as u64{return Err("經驗檔案格式或大小無效".into());}fs::read(path).map_err(|e|e.to_string())}
fn write(path:&Path,bytes:&[u8])->Result<(),String>{if let Ok(meta)=fs::symlink_metadata(path){if !meta.is_file()||meta.file_type().is_symlink(){return Err("經驗目標不是一般檔案".into());}}super::workspace::atomic_write(path,bytes)}
fn validate(entry:&Value)->Result<(),String>{
 if entry["schema"]!="agentcv-engineering-experience-1"||entry["evidenceScope"]!="historical-only"||entry["review"]["actor"]!="human"||entry["review"]["decision"]!="adopted"{return Err("只能收藏人類已核對的歷史經驗".into());}
 for key in ["id","name","method","lesson","limits"]{let text=entry[key].as_str().ok_or("經驗說明不完整")?;if text.trim().is_empty()||text.len()>64000{return Err("經驗說明不完整或過長".into());}}
 if entry["source"]["baselineId"].as_str().unwrap_or("").is_empty()||entry["source"]["samples"].as_array().is_none_or(|v|v.is_empty())||!entry["conditions"].is_array()||!entry["objects"].is_array(){return Err("經驗缺少實算基準、樣本或條件".into());}Ok(())
}
fn summary(id:&str,sha256:&str,e:&Value)->Value{json!({"id":id,"sha256":sha256,"name":e["name"],"method":e["method"],"lesson":e["lesson"],"limits":e["limits"],"conditions":e["conditions"],"projectName":e["source"]["projectName"],"at":e["at"],"evidenceScope":"historical-only"})}
pub(crate) fn operate(root:&Path,operation:&str,request:Value)->Result<Value,String>{
 let root=directories(root)?;
 match operation{
  "save"=>{let e=&request["entry"];validate(e)?;let bytes=serde_json::to_vec(e).map_err(|e|e.to_string())?;if bytes.len()>MAX{return Err("經驗內容超過2MB，請縮小比較範圍".into());}let hash=digest(&bytes);let id=format!("experience-{hash}");let metadata=summary(&id,&hash,e);write(&root.join("blobs").join(format!("{hash}.json")),&bytes)?;write(&root.join("entries").join(format!("{id}.json")),&serde_json::to_vec(&metadata).map_err(|e|e.to_string())?)?;Ok(json!({"id":id,"sha256":hash,"entry":metadata}))},
  "get"=>{let id=request["id"].as_str().ok_or("請指定經驗識別")?;let hash=identifier(id)?;let bytes=read(&root.join("blobs").join(format!("{hash}.json")))?;if digest(&bytes)!=hash{return Err("經驗內容與雜湊不一致".into());}let entry:Value=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;validate(&entry)?;let mut result=summary(id,hash,&entry);result["entry"]=entry;Ok(result)},
  "search"=>{let query=request["query"].as_str().unwrap_or("").to_lowercase();if query.len()>4000{return Err("搜尋文字過長".into());}let offset=request["offset"].as_u64().unwrap_or(0) as usize;let limit=request["limit"].as_u64().unwrap_or(12) as usize;if limit==0||limit>100||offset>100000{return Err("經驗搜尋分頁無效".into());}
   let terms:Vec<_>=query.split_whitespace().collect();let mut entries=Vec::new();let mut count=0;
   for file in fs::read_dir(root.join("entries")).map_err(|e|e.to_string())?{let file=file.map_err(|e|e.to_string())?;let name=file.file_name().to_string_lossy().into_owned();if !name.ends_with(".json"){continue;}identifier(name.trim_end_matches(".json"))?;count+=1;if count>10000{return Err("經驗庫超過一萬份，請整理後再搜尋".into());}let bytes=read(&file.path())?;let entry:Value=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;let searchable=String::from_utf8_lossy(&bytes).to_lowercase();if terms.iter().all(|t|searchable.contains(*t)){entries.push(entry);}}
   entries.sort_by(|a,b|b["at"].as_str().cmp(&a["at"].as_str()).then(a["id"].as_str().cmp(&b["id"].as_str())));let total=entries.len();Ok(json!({"entries":entries.into_iter().skip(offset).take(limit).collect::<Vec<_>>(),"total":total,"offset":offset,"limit":limit}))},
  _=>Err("不支援的經驗庫操作".into())
 }
}
async fn dispatch(app:tauri::AppHandle,operation:&'static str,request:Value)->Result<Value,String>{let root=app.path().app_data_dir().map_err(|e|e.to_string())?.join("engineering-experience");tauri::async_runtime::spawn_blocking(move||operate(&root,operation,request)).await.map_err(|e|e.to_string())?}
#[tauri::command]
pub async fn engineering_library_save(app:tauri::AppHandle,request:Value)->Result<Value,String>{dispatch(app,"save",request).await}
#[tauri::command]
pub async fn engineering_library_search(app:tauri::AppHandle,request:Value)->Result<Value,String>{dispatch(app,"search",request).await}
#[tauri::command]
pub async fn engineering_library_get(app:tauri::AppHandle,request:Value)->Result<Value,String>{dispatch(app,"get",request).await}

#[cfg(test)]mod tests{
 use super::*;
 fn entry()->Value{json!({"schema":"agentcv-engineering-experience-1","id":"local","name":"陰影造成錯邊","method":"分開定位兩個物體","lesson":"先核對邊屬於誰","limits":"只測過固定樣本","at":"2026-11-15","evidenceScope":"historical-only","review":{"actor":"human","decision":"adopted"},"source":{"baselineId":"fixed","samples":[{"unitId":"one"}],"projectName":"QA"},"conditions":[],"objects":[]})}
 #[test]fn stored_experience_roundtrip_search_and_tamper_detection(){let dir=std::env::temp_dir().join(format!("agentcv-experience-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));let saved=operate(&dir,"save",json!({"entry":entry()})).unwrap();let id=saved["id"].as_str().unwrap();assert_eq!(operate(&dir,"get",json!({"id":id})).unwrap()["entry"],entry());assert_eq!(operate(&dir,"search",json!({"query":"陰影"})).unwrap()["total"],1);assert!(operate(&dir,"get",json!({"id":"../../escape"})).is_err());fs::write(dir.join("blobs").join(format!("{}.json",saved["sha256"].as_str().unwrap())),b"{}").unwrap();assert!(operate(&dir,"get",json!({"id":id})).is_err());fs::remove_dir_all(dir).unwrap();}
 #[test]fn unreviewed_experience_is_not_published(){let dir=std::env::temp_dir().join(format!("agentcv-experience-unreviewed-{}",std::process::id()));let mut e=entry();e["review"]=Value::Null;assert!(operate(&dir,"save",json!({"entry":e})).is_err());fs::remove_dir_all(dir).unwrap();}
}
