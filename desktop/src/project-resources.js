import {copy,object,text} from './understanding-utils.js';

export const resourceInputSchema={type:'object',additionalProperties:{type:'object',required:['sha256','size','name'],additionalProperties:false,properties:{sha256:{type:'string',pattern:'^[a-f0-9]{64}$'},size:{type:'integer',minimum:1,maximum:67108864},name:{type:'string',minLength:1,maxLength:300}}}};
export function resourceBindingIssues(p,scheme){
 const errors=[],inputs=scheme?.execution?.resourceInputs;if(inputs===undefined)return errors;
 if(!object(inputs)||Object.keys(inputs).length>32)return [{code:'RESOURCE_INPUT_INVALID',path:'execution.resourceInputs',message:'模型或資料資產需要具名槽；最多32項'}];
 for(const [slot,ref]of Object.entries(inputs)){
  const asset=p.data?.resourceAssets?.find(a=>a.sha256===ref?.sha256);
  if(!slot.trim()||!object(ref)||!/^[a-f0-9]{64}$/.test(ref.sha256||'')||!Number.isSafeInteger(ref.size)||ref.size<1||ref.size>67108864||typeof ref.name!=='string'||!ref.name.trim())errors.push({code:'RESOURCE_INPUT_INVALID',path:'execution.resourceInputs.'+slot,message:'資產需有真實內容雜湊、大小和名稱'});
  else if(!asset||asset.size!==ref.size||asset.name!==ref.name)errors.push({code:'RESOURCE_ASSET_MISSING',path:'execution.resourceInputs.'+slot,message:'本專案沒有對應的模型或資料資產，請先在發布與運行面板加入原始檔案'});
 }return errors;
}
export async function addProjectResource(p,{name,mime='application/octet-stream',bytes}){
 const epoch=p.epoch,data=p.data;
 text(name,'資產名稱',300);if(!(bytes instanceof ArrayBuffer)||!bytes.byteLength||bytes.byteLength>67108864)throw Error('模型或資料檔案需為1 byte至64 MiB；超出時需另行配置大型資產傳輸');
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(v=>v.toString(16).padStart(2,'0')).join('');
 let raw='';const array=new Uint8Array(bytes);for(let i=0;i<array.length;i+=32768)raw+=String.fromCharCode(...array.subarray(i,i+32768));
 const existing=p.data.resourceAssets?.find(a=>a.sha256===sha256);if(existing)return {id:existing.id,name:existing.name,mime:existing.mime,size:existing.size,sha256};
 const asset={id:'resource-'+sha256,name,mime,size:bytes.byteLength,sha256,dataURL:`data:${mime};base64,${btoa(raw)}`};
 if(p.epoch!==epoch||p.data!==data)throw Error('專案已改變，未加入舊回合的模型資產');p.mutate('project_resource_added',()=>{if(p.epoch!==epoch||p.data!==data)throw Error('專案已改變');p.data.resourceAssets??=[];if(!p.data.resourceAssets.some(a=>a.sha256===sha256))p.data.resourceAssets.push(asset);});return {id:asset.id,name,mime,size:asset.size,sha256};
}
export function validateProjectResources(data){
 if(data.resourceAssets===undefined)return;if(!Array.isArray(data.resourceAssets)||data.resourceAssets.length>128)throw Error('模型與資料資產清單無效');const hashes=new Set();
 for(const a of data.resourceAssets)if(!object(a)||!/^[a-f0-9]{64}$/.test(a.sha256||'')||a.id!=='resource-'+a.sha256||hashes.has(a.sha256)||!Number.isSafeInteger(a.size)||a.size<1||a.size>67108864||typeof a.name!=='string'||!a.name.trim()||typeof a.dataURL!=='string'||!a.dataURL.startsWith('data:'))throw Error('模型與資料資產缺少原件、身份或大小');else hashes.add(a.sha256);
}
export async function installProjectResources(p,invoke){
 const refs=Object.values(p.purposeScheme?.execution?.resourceInputs||{});if(!refs.length)return {installed:0};
 const issues=resourceBindingIssues(p,p.purposeScheme);if(issues.length)throw Error(issues.map(e=>e.message).join('；'));
 // Native status uses a verified file stamp cache. Check each new dispatch so
 // removing a native resource after an earlier successful run can be repaired.
 const missing=refs;
 const epoch=p.epoch,data=p.data,status=await invoke('cv_resource_status',{resources:missing});if(p.epoch!==epoch||p.data!==data)throw Error('專案已改變，未採用模型資產狀態');
 for(const hash of status.missing||[]){const asset=p.data.resourceAssets.find(a=>a.sha256===hash);await invoke('cv_resource_install',{request:asset});if(p.epoch!==epoch||p.data!==data)throw Error('專案已改變，停止安裝模型資產');}
 return {installed:(status.missing||[]).length};
}
