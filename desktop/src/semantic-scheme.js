import {understandingState,understandingEntries,understandingFingerprint} from './project-understanding.js';
import {copy,stable,strings} from './understanding-utils.js';

const id={type:'string',minLength:1,maxLength:200},ids={type:'array',minItems:1,maxItems:256,uniqueItems:true,items:id};
export const outputMeaningSchema={type:'object',required:['aboutIds','role'],additionalProperties:false,properties:{aboutIds:ids,role:{enum:['observation','estimate','measurement','context']}}};
export const understandingBindingSchema={type:'object',required:['revision','fingerprint','aboutIds'],additionalProperties:false,properties:{revision:{type:'integer',minimum:1},fingerprint:id,aboutIds:ids}};
export function schemeAboutIds(scheme){
 return [...new Set([...(scheme.understanding?.aboutIds||[]),...(scheme.metricBindings||[]).map(b=>b.quantityId),...(scheme.operatorGraph?.nodes||[]).flatMap(n=>[...(n.aboutIds||[]),...(n.expected_outputs||[]).flatMap(o=>o.meaning?.aboutIds||[]),...Object.values(n.inputs||{}).flatMap(o=>o.meaning?.aboutIds||[])])].filter(Boolean))];
}
export function bindSchemeUnderstanding(p,input){
 const s=understandingState(p);if(!s.current)throw Error('请先在共同理解面板核对对象、关系及量测含义');
 const scheme=copy(input),aboutIds=schemeAboutIds(scheme);if(!aboutIds.length)throw Error('请先让节点、产物与量测引用共同理解中的识别；宿主不会猜它们的含义');
 scheme.understanding={revision:s.revision,fingerprint:understandingFingerprint(s.current.content,aboutIds),aboutIds};return scheme;
}
export function auditSchemeUnderstanding(p,scheme,{required=false}={}){
 const errors=[],warnings=[],add=(code,path,message)=>errors.push({code,path,message,hint:'用 get_project_understanding 核对含义与来源，修改节点或量测引用，再用 bind_scheme_understanding 绑定并重新验证。'}),binding=scheme?.understanding;
 if(!binding){(required?errors:warnings).push({code:'UNDERSTANDING_NOT_BOUND',path:'understanding',message:'此方案尚未连到已核对的共同理解；可保留旧方案实算，但不能作为完整语义验收或发布。'});return {ok:!errors.length,errors,warnings,status:'UNBOUND'};}
 const current=understandingState(p).current;
 if(!current){add('UNDERSTANDING_REQUIRED','understanding','此项目尚无人类核对的共同理解');return {ok:false,errors,warnings,status:'MISSING'};}
 const entries=understandingEntries(current.content),byId=new Map(entries.map(e=>[e.id,e])),all=schemeAboutIds(scheme);
 try{strings(binding.aboutIds,'方案所指内容');if(!Number.isSafeInteger(binding.revision)||binding.revision<1||binding.revision>current.revision)throw Error('共同理解版本无效');if(all.some(id=>!binding.aboutIds.includes(id)))throw Error('有节点或量测的含义尚未纳入方案绑定');const expected=understandingFingerprint(current.content,binding.aboutIds);if(expected!==binding.fingerprint)add('UNDERSTANDING_STALE','understanding.fingerprint','检测含义已改变；旧方案需重新核对及回归');}catch(e){add('UNDERSTANDING_REFERENCE_INVALID','understanding',e.message);}
 const check=(ids,path)=>{try{strings(ids,'节点或产物所指内容');if(!ids.length)throw Error('尚未指明这个步骤处理什么');for(const id of ids)if(!byId.has(id))throw Error('引用不存在的共同理解：'+id);}catch(e){add('MEANING_REFERENCE_INVALID',path,e.message);}};
 const nodes=scheme.operatorGraph?.nodes||[],nodeById=new Map(nodes.map(n=>[n.id,n]));
 for(const [index,n]of nodes.entries()){
  const path=`operatorGraph.nodes[${index}]`;check(n.aboutIds,path+'.aboutIds');
  for(const [j,o]of (n.expected_outputs||[]).entries()){
   if(o.meaning){check(o.meaning.aboutIds,path+`.expected_outputs[${j}].meaning`);if(!['observation','estimate','measurement','context'].includes(o.meaning.role))add('MEANING_ROLE_INVALID',path+`.expected_outputs[${j}].meaning.role`,'请区分实际观察、推估、量测和背景资料');}
   else if(['points','contours','roi','measurement','mask'].includes(o.dataContract?.kind))add('OUTPUT_MEANING_REQUIRED',path+`.expected_outputs[${j}]`,'几何或量测产物需要说明它代表哪个对象或量');
  }
  for(const [slot,input]of Object.entries(n.inputs||{})){
   const producer=nodeById.get(input.nodeId)?.expected_outputs?.find(o=>o.id===input.artifactId);
   if(producer?.meaning&&stable(producer.meaning)!==stable(input.meaning))add('INPUT_MEANING_MISMATCH',path+'.inputs.'+slot,'上下游传递的对象或量测含义不一致；同样是轮廓也不能互相替换');
  }
 }
 for(const [i,b]of (scheme.metricBindings||[]).entries()){
  const target=byId.get(b.quantityId),metric=scheme.classificationSpec?.metrics?.find(m=>m.id===b.metric);
  const isBooleanPredicate=metric?.type==='boolean';
  const validTarget=isBooleanPredicate?['quantities','defects','relations'].includes(target?.kind):target?.kind==='quantities';
  if(!validTarget){add('QUANTITY_BINDING_REQUIRED',`metricBindings[${i}].quantityId`,isBooleanPredicate?'布尔分类指标需连到共同理解中的物理量测、缺陷定义或关系':'分类用的量需要连到共同理解中「要量什么」');continue;}
  if(!isBooleanPredicate&&metric?.type!=='enum'&&target.unit!==metric?.unit)add('QUANTITY_UNIT_MISMATCH',`metricBindings[${i}]`,'量测定义与分类指标使用不同单位');
  const n=nodeById.get(b.nodeId);if(n&&!(n.aboutIds||[]).includes(b.quantityId))add('QUANTITY_PRODUCER_MISMATCH',`metricBindings[${i}]`,'产生此数值的节点尚未声明它负责这项量测');
 }
 const unresolved=entries.filter(e=>all.includes(e.id)&&e.state==='unresolved');
 if(unresolved.length)warnings.push({code:'UNDERSTANDING_UNRESOLVED',path:'understanding',message:'仍未弄清楚：'+unresolved.map(e=>e.name).join('、')});
 return {ok:!errors.length,errors,warnings,status:errors.length?'NEEDS_REVIEW':'BOUND',revision:current.revision,unresolved:unresolved.map(e=>e.id)};
}
