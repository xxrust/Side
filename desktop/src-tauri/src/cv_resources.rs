//! Explicit non-image resources, such as trained weights. Installation checks
//! bytes once; dispatch only carries content identities and verified local paths.
use serde_json::{json,Value};
use base64::{engine::general_purpose::STANDARD,Engine};
use sha2::{Digest,Sha256};
use std::{collections::BTreeMap,fs,path::PathBuf,sync::{Mutex,OnceLock},time::SystemTime};
type FileStamp=(u64,SystemTime,Option<(i64,i64)>);
static VERIFIED:OnceLock<Mutex<BTreeMap<PathBuf,FileStamp>>> = OnceLock::new();
fn stamp(metadata:&fs::Metadata)->Result<FileStamp,String>{
 #[cfg(unix)] let changed={use std::os::unix::fs::MetadataExt;Some((metadata.ctime(),metadata.ctime_nsec()))};
 #[cfg(not(unix))] let changed=None;
 Ok((metadata.len(),metadata.modified().map_err(|e|e.to_string())?,changed))
}
fn root()->Result<PathBuf,String>{let path=crate::cv_runtime::runtime_root().join("resource-assets");fs::create_dir_all(&path).map_err(|e|e.to_string())?;if fs::symlink_metadata(&path).map_err(|e|e.to_string())?.file_type().is_symlink(){return Err("模型資產目錄不能是符號連結".into());}path.canonicalize().map_err(|e|e.to_string())}
fn hash(refs:&Value)->Result<&str,String>{let hash=refs["sha256"].as_str().ok_or("模型資產缺少內容雜湊")?;if hash.len()!=64||!hash.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase()){return Err("模型資產雜湊無效".into());}Ok(hash)}
fn suffix(reference:&Value)->String{std::path::Path::new(reference["name"].as_str().unwrap_or("")).extension().and_then(|s|s.to_str()).filter(|s|!s.is_empty()&&s.len()<=16&&s.bytes().all(|b|b.is_ascii_alphanumeric())).unwrap_or("bin").to_lowercase()}
fn verify(reference:&Value)->Result<PathBuf,String>{
 let hash=hash(reference)?;let path=root()?.join(format!("{hash}.{}",suffix(reference)));let metadata=fs::symlink_metadata(&path).map_err(|_|"模型資產尚未安裝")?;let size=reference["size"].as_u64().ok_or("模型資產缺少大小")?;
 if !metadata.is_file()||metadata.file_type().is_symlink()||metadata.len()!=size||size==0||size>67108864{return Err("模型資產的檔案或大小不符".into());}
 let stamp=stamp(&metadata)?;let mut cache=VERIFIED.get_or_init(Default::default).lock().map_err(|_|"模型資產核對忙碌")?;
 if cache.get(&path)!=Some(&stamp){let bytes=fs::read(&path).map_err(|e|e.to_string())?;if format!("{:x}",Sha256::digest(&bytes))!=hash{return Err("模型資產內容已改變".into());}cache.insert(path.clone(),stamp);}
 Ok(path)
}
#[tauri::command]
pub fn cv_resource_status(resources:Vec<Value>)->Result<Value,String>{if resources.len()>32{return Err("模型資產過多".into());}let mut missing=Vec::new();for reference in resources{let h=hash(&reference)?.to_string();if verify(&reference).is_err(){missing.push(h);}}Ok(json!({"missing":missing}))}
#[tauri::command]
pub fn cv_resource_install(request:Value)->Result<Value,String>{
 let expected=hash(&request)?.to_string();let url=request["dataURL"].as_str().ok_or("模型資產缺少原始內容")?;if url.len()>90*1024*1024{return Err("模型資產超過傳輸上限".into());}
 let (_,encoded)=url.split_once(";base64,").ok_or("模型資產需要 Base64 原始內容")?;let bytes=STANDARD.decode(encoded).map_err(|_|"模型資產編碼無效")?;
 if bytes.is_empty()||bytes.len()>67108864||request["size"].as_u64()!=Some(bytes.len()as u64)||format!("{:x}",Sha256::digest(&bytes))!=expected{return Err("模型資產內容、雜湊或大小不符".into());}
 let path=root()?.join(format!("{expected}.{}",suffix(&request)));if let Ok(meta)=fs::symlink_metadata(&path){if !meta.is_file()||meta.file_type().is_symlink(){return Err("模型資產目標不安全".into());}}
 crate::workspace::atomic_write(&path,&bytes)?;VERIFIED.get_or_init(Default::default).lock().map_err(|_|"模型資產核對忙碌")?.remove(&path);verify(&request)?;Ok(json!({"sha256":expected,"size":bytes.len(),"status":"VERIFIED"}))
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn real_resource_bytes_reject_tampering_and_repair_missing_install(){
  let bytes=format!("QA resource {} {:?}",std::process::id(),std::time::SystemTime::now()).into_bytes();let hash=format!("{:x}",Sha256::digest(&bytes));let reference=json!({"name":"qa-resource.bin","sha256":hash,"size":bytes.len(),"dataURL":format!("data:application/octet-stream;base64,{}",STANDARD.encode(&bytes))});
  assert_eq!(cv_resource_install(reference.clone()).unwrap()["status"],"VERIFIED");let path=verify(&reference).unwrap();let modified=fs::metadata(&path).unwrap().modified().unwrap();let mut tampered=bytes.clone();tampered[0]^=1;fs::write(&path,&tampered).unwrap();
  #[cfg(unix)] fs::File::options().write(true).open(&path).unwrap().set_modified(modified).unwrap();
  #[cfg(not(unix))] let _=modified;
  assert!(verify(&reference).is_err());assert_eq!(cv_resource_status(vec![reference.clone()]).unwrap()["missing"],json!([hash]));
  cv_resource_install(reference.clone()).unwrap();let mut request=json!({"resourceInputs":{"settings":reference}});resolve(&mut request,None).unwrap();assert_eq!(request["resourcePaths"]["settings"]["sha256"],hash);
  fs::remove_file(&path).unwrap();assert!(verify(&request["resourceInputs"]["settings"]).is_err());
  let mut false_hash=request["resourceInputs"]["settings"].clone();false_hash["sha256"]=json!("a".repeat(64));assert!(cv_resource_install(false_hash).is_err());
 }
}
pub(crate) fn resolve(request:&mut Value,definition:Option<&Value>)->Result<(),String>{
 let resources=if let Some(definition)=definition{definition["execution"]["resourceInputs"].clone()}else{request["resourceInputs"].clone()};
 if resources.is_null(){request["resourcePaths"]=json!({});request["resourceInputs"]=json!({});return Ok(());}let resources=resources.as_object().ok_or("模型資產需要具名槽")?;if resources.len()>32{return Err("模型資產過多".into());}
 let mut paths=serde_json::Map::new();for(slot,reference)in resources{if slot.trim().is_empty()||slot.len()>200{return Err("模型資產槽名無效".into());}paths.insert(slot.clone(),json!({"path":verify(reference)?.to_string_lossy(),"sha256":reference["sha256"],"size":reference["size"],"name":reference["name"]}));}
 request["resourcePaths"]=Value::Object(paths);request["resourceInputs"]=Value::Object(resources.clone());Ok(())
}
