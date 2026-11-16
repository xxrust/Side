import {validateExperience} from './engineering-experience.js';
import {stable,text,copy} from './understanding-utils.js';

function open(){return new Promise((resolve,reject)=>{const r=indexedDB.open('agentcv-engineering-experience',1);r.onupgradeneeded=()=>r.result.createObjectStore('entries',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
const wait=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
function summary(id,sha256,entry){return {id,sha256,name:entry.name,method:entry.method,lesson:entry.lesson,limits:entry.limits,conditions:entry.conditions.map(c=>({name:c.name,description:c.description})),projectName:entry.source.projectName,at:entry.at,evidenceScope:'historical-only'};}
export function createEngineeringExperienceLibrary({invoke}={}){
 const native=invoke||(globalThis.__TAURI_INTERNALS__?async(name,args)=>(await import('@tauri-apps/api/core')).invoke(name,args):null);
 return {
  async save(entry){
   validateExperience(entry);if(entry.review?.decision!=='adopted')throw Error('請先由人類核對這份經驗');if(native)return native('engineering_library_save',{request:{entry}});
   const bytes=new TextEncoder().encode(stable(entry)),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join(''),id='experience-'+hash,row={...summary(id,hash,entry),entry:copy(entry)};
   const db=await open();try{await new Promise((resolve,reject)=>{const transaction=db.transaction('entries','readwrite');transaction.objectStore('entries').put(row);transaction.oncomplete=resolve;transaction.onerror=()=>reject(transaction.error);});return {id,sha256:hash,entry:summary(id,hash,entry)};}finally{db.close();}
  },
  async search({query='',offset=0,limit=12}={}){
   text(query,'經驗搜尋',1000,{empty:true});if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('經驗搜尋分頁無效');if(native)return native('engineering_library_search',{request:{query,offset,limit}});
   const db=await open();try{const terms=query.toLocaleLowerCase().split(/\s+/).filter(Boolean),all=await wait(db.transaction('entries').objectStore('entries').getAll()),rows=all.filter(row=>terms.every(q=>JSON.stringify(summary(row.id,row.sha256,row.entry)).toLocaleLowerCase().includes(q))).sort((a,b)=>b.at.localeCompare(a.at));return {entries:rows.slice(offset,offset+limit).map(row=>summary(row.id,row.sha256,row.entry)),total:rows.length,offset,limit};}finally{db.close();}
  },
  async get(id){
   if(typeof id!=='string'||!/^experience-[a-f0-9]{64}$/.test(id))throw Error('經驗識別無效');if(native)return native('engineering_library_get',{request:{id}});
   const db=await open();try{const row=await wait(db.transaction('entries').objectStore('entries').get(id));if(!row)throw Error('經驗不存在');validateExperience(row.entry);const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable(row.entry))))].map(v=>v.toString(16).padStart(2,'0')).join('');if(id!=='experience-'+hash)throw Error('經驗內容與雜湊不一致');return row;}finally{db.close();}
  }
 };
}
