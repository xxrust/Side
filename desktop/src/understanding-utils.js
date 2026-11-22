// Change tokens detect revisions; image/file evidence continues to use the
// host-verified SHA-256. These tokens are not signatures or accuracy claims.
export const copy=value=>value===undefined?undefined:structuredClone(value);
export const stable=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export function changeToken(value){
 const s=stable(value);let a=2166136261,b=2246822507;
 for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b^s.charCodeAt(i),3266489909);}
 return 'meaning-1:'+s.length+':'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}
export const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export function text(value,label,max=8000,{empty=false}={}){
 if(typeof value!=='string'||value.length>max||!empty&&!value.trim())throw Error(`${label}需要${max}字以内的${empty?'':'非空'}文字`);
 return value.trim();
}
export function strings(value,label,max=256){
 if(!Array.isArray(value)||value.length>max||value.some(v=>typeof v!=='string'||!v.trim()||v.length>200)||new Set(value).size!==value.length)throw Error(`${label}需要不重复的识别清单`);
 return [...value];
}
export function boundedJson(value,label,max=512*1024){
 const seen=new Set();let nodes=0;
 function visit(v,depth){
  if(++nodes>30000||depth>24)throw Error(label+'内容过多');
  if(v===null||typeof v==='string'||typeof v==='boolean')return;
  if(typeof v==='number'&&Number.isFinite(v))return;
  if(!object(v)&&!Array.isArray(v)||seen.has(v))throw Error(label+'需要有限、可保存的资料');
  seen.add(v);for(const [k,x]of Object.entries(v)){if(['__proto__','constructor','prototype'].includes(k))throw Error(label+'包含不允许的字段');visit(x,depth+1);}seen.delete(v);
 }
 visit(value,0);if(stable(value).length>max)throw Error(label+'内容过大');return value;
}
