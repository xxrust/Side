import {understandingState,understandingEntries,understandingFingerprint} from './project-understanding.js';
import {copy,stable,strings} from './understanding-utils.js';

const id={type:'string',minLength:1,maxLength:200},ids={type:'array',minItems:1,maxItems:256,uniqueItems:true,items:id};
export const outputMeaningSchema={type:'object',required:['aboutIds','role'],additionalProperties:false,properties:{aboutIds:ids,role:{enum:['observation','estimate','measurement','context']}}};
export const understandingBindingSchema={type:'object',required:['revision','fingerprint','aboutIds'],additionalProperties:false,properties:{revision:{type:'integer',minimum:1},fingerprint:id,aboutIds:ids}};
export function schemeAboutIds(scheme){
 return [...new Set([...(scheme.understanding?.aboutIds||[]),...(scheme.metricBindings||[]).map(b=>b.quantityId),...(scheme.operatorGraph?.nodes||[]).flatMap(n=>[...(n.aboutIds||[]),...(n.expected_outputs||[]).flatMap(o=>o.meaning?.aboutIds||[]),...Object.values(n.inputs||{}).flatMap(o=>o.meaning?.aboutIds||[])])].filter(Boolean))];
}
export function bindSchemeUnderstanding(p,input){
 const s=understandingState(p);if(!s.current)throw Error('請先在共同理解面板核對對象、關係及量測含義');
 const scheme=copy(input),aboutIds=schemeAboutIds(scheme);if(!aboutIds.length)throw Error('請先讓節點、產物與量測引用共同理解中的識別；宿主不會猜它們的含義');
 scheme.understanding={revision:s.revision,fingerprint:understandingFingerprint(s.current.content,aboutIds),aboutIds};return scheme;
}
export function auditSchemeUnderstanding(p,scheme,{required=false}={}){
 const errors=[],warnings=[],add=(code,path,message)=>errors.push({code,path,message,hint:'用 get_project_understanding 核對含義與來源，修改節點或量測引用，再用 bind_scheme_understanding 綁定並重新驗證。'}),binding=scheme?.understanding;
 if(!binding){(required?errors:warnings).push({code:'UNDERSTANDING_NOT_BOUND',path:'understanding',message:'此方案尚未連到已核對的共同理解；可保留舊方案實算，但不能作為完整語義驗收或發布。'});return {ok:!errors.length,errors,warnings,status:'UNBOUND'};}
 const current=understandingState(p).current;
 if(!current){add('UNDERSTANDING_REQUIRED','understanding','此專案尚無人類核對的共同理解');return {ok:false,errors,warnings,status:'MISSING'};}
 const entries=understandingEntries(current.content),byId=new Map(entries.map(e=>[e.id,e])),all=schemeAboutIds(scheme);
 try{strings(binding.aboutIds,'方案所指內容');if(!Number.isSafeInteger(binding.revision)||binding.revision<1||binding.revision>current.revision)throw Error('共同理解版本無效');if(all.some(id=>!binding.aboutIds.includes(id)))throw Error('有節點或量測的含義尚未納入方案綁定');const expected=understandingFingerprint(current.content,binding.aboutIds);if(expected!==binding.fingerprint)add('UNDERSTANDING_STALE','understanding.fingerprint','檢測含義已改變；舊方案需重新核對及回歸');}catch(e){add('UNDERSTANDING_REFERENCE_INVALID','understanding',e.message);}
 const check=(ids,path)=>{try{strings(ids,'節點或產物所指內容');if(!ids.length)throw Error('尚未指明這個步驟處理什麼');for(const id of ids)if(!byId.has(id))throw Error('引用不存在的共同理解：'+id);}catch(e){add('MEANING_REFERENCE_INVALID',path,e.message);}};
 const nodes=scheme.operatorGraph?.nodes||[],nodeById=new Map(nodes.map(n=>[n.id,n]));
 for(const [index,n]of nodes.entries()){
  const path=`operatorGraph.nodes[${index}]`;check(n.aboutIds,path+'.aboutIds');
  for(const [j,o]of (n.expected_outputs||[]).entries()){
   if(o.meaning){check(o.meaning.aboutIds,path+`.expected_outputs[${j}].meaning`);if(!['observation','estimate','measurement','context'].includes(o.meaning.role))add('MEANING_ROLE_INVALID',path+`.expected_outputs[${j}].meaning.role`,'請區分實際觀察、推估、量測和背景資料');}
   else if(['points','contours','roi','measurement','mask'].includes(o.dataContract?.kind))add('OUTPUT_MEANING_REQUIRED',path+`.expected_outputs[${j}]`,'幾何或量測產物需要說明它代表哪個對象或量');
  }
  for(const [slot,input]of Object.entries(n.inputs||{})){
   const producer=nodeById.get(input.nodeId)?.expected_outputs?.find(o=>o.id===input.artifactId);
   if(producer?.meaning&&stable(producer.meaning)!==stable(input.meaning))add('INPUT_MEANING_MISMATCH',path+'.inputs.'+slot,'上下游傳遞的對象或量測含義不一致；同樣是輪廓也不能互相替換');
  }
 }
 for(const [i,b]of (scheme.metricBindings||[]).entries()){
  const q=byId.get(b.quantityId),metric=scheme.classificationSpec?.metrics?.find(m=>m.id===b.metric);
  if(q?.kind!=='quantities'){add('QUANTITY_BINDING_REQUIRED',`metricBindings[${i}].quantityId`,'分類用的量需要連到共同理解中「要量什麼」');continue;}
  if(metric?.type==='boolean'?q.unit!=='boolean':metric?.type!=='enum'&&q.unit!==metric?.unit)add('QUANTITY_UNIT_MISMATCH',`metricBindings[${i}]`,'量測定義與分類指標使用不同單位');
  const n=nodeById.get(b.nodeId);if(n&&!(n.aboutIds||[]).includes(b.quantityId))add('QUANTITY_PRODUCER_MISMATCH',`metricBindings[${i}]`,'產生此數值的節點尚未聲明它負責這項量測');
 }
 const unresolved=entries.filter(e=>all.includes(e.id)&&e.state==='unresolved');
 if(unresolved.length)warnings.push({code:'UNDERSTANDING_UNRESOLVED',path:'understanding',message:'仍未弄清楚：'+unresolved.map(e=>e.name).join('、')});
 return {ok:!errors.length,errors,warnings,status:errors.length?'NEEDS_REVIEW':'BOUND',revision:current.revision,unresolved:unresolved.map(e=>e.id)};
}
