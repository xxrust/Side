import {schemeFingerprint} from './purpose-compiler.js';
import {compileClassificationSpec} from './classification-spec.js';
import {resolveWorkpieceExpected} from './workpiece-expected-label.js';
import {acceptanceConditions,validateConditionIds,freezeConditions,conditionCoverage,observedRateInterval} from './acceptance-conditions.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
import {understandingState,understandingFingerprint} from './project-understanding.js';
import {imageEvidenceDomain,summarizeEvidenceDomains} from './acquisition-manifest.js';

const copy=v=>v==null?v:structuredClone(v),now=()=>new Date().toISOString();
const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const hash=i=>i?.contentSha256||i?.assetRef?.sha256||i?.sha256;
const workpieceInstanceOf=i=>{const id=i?.acquisition?.workpieceInstanceId;return typeof id==='string'&&id.trim()?id.trim():'';};
const sampleWorkpieceInstances=(u,p)=>new Set([...(Array.isArray(u?.workpieceInstanceIds)?u.workpieceInstanceIds:[]),...(u?.workpieceInstanceId?[u.workpieceInstanceId]:[]),...(u?.imageIds||[]).map(id=>workpieceInstanceOf(p.imageRecord(id)))].filter(Boolean));
const state=p=>p.data.acceptanceWorkspace||{schema:'agentcv-project-acceptance-1',assignments:{},baselines:[],cases:[],agreements:[]};
const edit=(p,action,fn)=>p.mutate(action,()=>{p.data.acceptanceWorkspace??=copy(state(p));fn(p.data.acceptanceWorkspace);});
const scheme=p=>p.purposeScheme||p.data.purposeScheme;
// Algorithm changes may be compared under one agreement. Changing the input
// definition or classification rules requires human reconfirmation.
const contract=p=>{const s=scheme(p),meaning=understandingState(p).current?.content;let fingerprint=null;if(s?.understanding&&meaning)try{fingerprint=understandingFingerprint(meaning,s.understanding.aboutIds);}catch{fingerprint='NEEDS_REVIEW';}return {classificationSpec:s?.classificationSpec||null,unit:s?.execution?.unit||null,inputSlots:s?.execution?.inputSlots||[],referenceInputs:s?.execution?.referenceInputs||{},...(s?.understanding?{understanding:{fingerprint,conditions:freezeConditions(p)}}:{})};};
export const acceptanceCriteria=[['maxMissRate','漏检率上限'],['maxFalseRejectRate','误剔率上限'],['maxMismatchRate','分类不一致率上限'],['maxFaultRate','执行故障率上限'],['maxCycleMs','完整主机周期上限（ms）']];
export function acceptanceQuestions(p){
 const s=state(p),d=s.draft||{},q=[];
 const add=(code,question)=>q.push({id:code,code,path:'acceptanceWorkspace',question,blocking:false});
 for(const [key,label]of acceptanceCriteria){const v=d[key];if(!Number.isFinite(v)||v<0||(key==='maxCycleMs'?v===0:v>1))add('ACCEPTANCE_'+key,`请提供${label}${key==='maxCycleMs'?'，含结果保存，不含相机／PLC延迟':'（0–100%）'}及依据。`);}
 for(const [key,label]of [['unitDescription','一件工件与多相机输入的对应'],['missingPolicy','量测失败时的产品归类'],['faultPolicy','执行故障时的处置与产线去向'],['source','验收要求的来源']])if(!d[key]?.trim())add('ACCEPTANCE_'+key,`请确认${label}。`);
 if(!compileClassificationSpec(scheme(p)?.classificationSpec).ok)add('ACCEPTANCE_CLASSIFICATION','请先补齐互斥且完备的分类规格。');
 return q;
}
export function currentAgreement(p){
 const s=state(p),a=s.agreements?.at(-1);return a&&auditSchemeUnderstanding(p,scheme(p)).ok&&stable(a.contract)===stable(contract(p))&&stable(a.criteria)===stable(s.draft)?a:null;
}
export function proposeAcceptance(p,draft){
 if(!draft||typeof draft!=='object'||Array.isArray(draft))throw Error('需要完整验收约定草案');
 const allowed=[...acceptanceCriteria.map(c=>c[0]),'unitDescription','missingPolicy','faultPolicy','source'];
 const clean=Object.fromEntries(allowed.filter(k=>draft[k]!==undefined).map(k=>[k,copy(draft[k])]));
 for(const [k,v]of Object.entries(clean))if(acceptanceCriteria.some(c=>c[0]===k)?v!==null&&(!Number.isFinite(v)||v<0||(k==='maxCycleMs'?v===0:v>1)):typeof v!=='string'||v.length>4000)throw Error('验收字段无效：'+k);
 edit(p,'acceptance_draft_updated',s=>s.draft=clean);return acceptanceContext(p);
}
export function confirmAcceptance(p){
 const questions=acceptanceQuestions(p);if(questions.length){const error=Error('验收条件未完整，请先回答待确认问题');error.questions=questions;throw error;}
 const a={id:crypto.randomUUID(),at:now(),actor:'human',contract:copy(contract(p)),criteria:copy(state(p).draft)};
 edit(p,'acceptance_confirmed',s=>s.agreements.push(a));return copy(a);
}
export function assignAcceptanceSample(p,imageId,{partition,group='',condition='',conditionIds=state(p).assignments[imageId]?.conditionIds||[]}={}){
 if(!p.imageRecord(imageId)||!['development','acceptance','unassigned'].includes(partition))throw Error('请选有效图片与资料集');
 if(typeof group!=='string'||typeof condition!=='string'||group.length>200||condition.length>1000)throw Error('批次／条件文字过长');
 const s=state(p),rec=p.imageRecord(imageId),h=hash(rec),wp=workpieceInstanceOf(rec);
 const others=[
  ...Object.entries(s.assignments).filter(([id])=>id!==imageId).map(([id,a])=>({...a,hash:hash(p.imageRecord(id)),workpieceInstanceIds:new Set([workpieceInstanceOf(p.imageRecord(id))].filter(Boolean))})),
  ...s.baselines.flatMap(b=>b.samples.flatMap(u=>{const wpIds=sampleWorkpieceInstances(u,p);return u.identities.map(i=>({hash:i.sha256,group:u.group,workpieceInstanceIds:wpIds,partition:b.partition}));}))
 ];
 if(partition!=='unassigned'&&others.some(a=>a.partition!=='unassigned'&&a.partition!==partition&&((h&&a.hash===h)||(group.trim()&&a.group===group.trim())||(wp&&a.workpieceInstanceIds.has(wp)))))throw Error('相同图片内容或同一批次／工件（含同工件多相机或多条件实例）不能跨开发集与保留验收集；既有固定基准亦保留隔离。');
 validateConditionIds(p,conditionIds);
 edit(p,'acceptance_sample_assigned',s=>s.assignments[imageId]={partition,group:group.trim(),condition:condition.trim(),conditionIds:copy(conditionIds)});
}
export function assignAcceptanceSamples(p,assignments){
 if(!Array.isArray(assignments)||!assignments.length)throw Error('没有要分配的图片');
 // Validate the whole batch before one undo checkpoint; never copy a large
 // project once per image or leave a partially assigned selection on failure.
 const candidate=copy(state(p)),shadow={data:{...p.data,acceptanceWorkspace:candidate},imageRecord:id=>p.imageRecord(id),mutate:(_,fn)=>fn()};
 for(const a of assignments)assignAcceptanceSample(shadow,a.imageId,a);
 edit(p,'acceptance_samples_assigned',s=>s.assignments=candidate.assignments);
}
export function freezeAcceptanceBaseline(p,{partition,title,units}={}){
 if(!['development','acceptance'].includes(partition))throw Error('请选开发或保留验收集');
 const s=state(p),fixed=new Set(Object.values(scheme(p)?.execution?.referenceInputs||{}));
 const candidates=units||Object.entries(s.assignments).filter(([,a])=>a.partition===partition).filter(([id])=>!fixed.has(id)).map(([id])=>({id,imageIds:[id]}));
 if(!Array.isArray(candidates)||!candidates.length)throw Error('此集合没有工件；请先分配真实图片');
 if(!units&&(scheme(p)?.execution?.inputSlots||[]).filter(s=>s.required).length>1)throw Error('多相机方案需要明确工件 views；请用固定基准的 units 定义，不能把独立图片自动合件');
 const seen=new Set(),samples=candidates.map(u=>{
  if(!u.id||seen.has(u.id)||!Array.isArray(u.imageIds)||!u.imageIds.length)throw Error('工件 ID 必须唯一且含原图');seen.add(u.id);
  const identities=u.imageIds.map(id=>{const i=p.imageRecord(id),a=s.assignments[id];if(!i||fixed.has(id)||a?.partition!==partition||!hash(i))throw Error('基准图必须已分组且具有真实内容指纹');return {imageId:id,sha256:hash(i)};});
  const slots=scheme(p)?.execution?.inputSlots||[];if(slots.filter(s=>s.required).length>1&&(!u.views||slots.some(s=>s.required&&!u.imageIds.includes(u.views[s.id]))))throw Error('多视图工件缺少必要输入槽对应');
  const expected=resolveWorkpieceExpected(p,u).expected;
  for(const imageId of u.imageIds)validateConditionIds(p,s.assignments[imageId]?.conditionIds||[]);
  if(expected&&(expected.provenance?.type!=='human'||expected.provenance?.status!=='confirmed'||!expected.provenance?.ref||expected.categoryIds?.length!==1))throw Error('基准答案必须有人工确认来源与唯一类别');
  const domains=u.imageIds.map(id=>imageEvidenceDomain(p.imageRecord(id),p));
  const evidenceDomain=domains.includes('blender_sim')?'blender_sim':domains.includes('field_live')?'field_live':domains.includes('real_capture')?'real_capture':'unspecified';
  const wpIds=[...new Set(u.imageIds.map(id=>workpieceInstanceOf(p.imageRecord(id))).filter(Boolean))];
  return {id:u.id,imageIds:copy(u.imageIds),...(u.views?{views:copy(u.views)}:{}),identities,evidenceDomain,expected:copy(expected),group:s.assignments[u.imageIds[0]]?.group||'',condition:s.assignments[u.imageIds[0]]?.condition||'',conditionIds:[...new Set(u.imageIds.flatMap(id=>s.assignments[id]?.conditionIds||[]))],...(wpIds.length===1?{workpieceInstanceId:wpIds[0]}:wpIds.length>1?{workpieceInstanceId:wpIds[0],workpieceInstanceIds:wpIds}:{})};
 });
 const oppositeWpIds=new Set(s.baselines.filter(b=>b.partition!==partition).flatMap(b=>b.samples.flatMap(u=>[...sampleWorkpieceInstances(u,p)])));
 for(const u of samples){
  for(const wp of sampleWorkpieceInstances(u,p)){
   if(oppositeWpIds.has(wp))throw Error(`同一工件实例（workpieceInstanceId: ${wp}）不能跨开发集与保留验收集；既有固定基准亦保留隔离。`);
  }
 }
 const uniqueHashes=new Set(samples.flatMap(u=>u.identities.map(i=>i.sha256)));if(uniqueHashes.size!==samples.reduce((n,u)=>n+u.identities.length,0))throw Error('固定基准不能重复计入相同内容；请移除重复图片');
 const domainSummary=summarizeEvidenceDomains(samples.map(u=>u.evidenceDomain));
 const b={id:crypto.randomUUID(),title:String(title||`${partition==='development'?'开发':'保留验收'}基准`).slice(0,200),partition,at:now(),conditions:freezeConditions(p),domainSummary,schemeFingerprint:schemeFingerprint(scheme(p)),contract:copy(contract(p)),agreementId:currentAgreement(p)?.id||null,samples,referenceIdentities:Object.entries(scheme(p)?.execution?.referenceInputs||{}).map(([slot,id])=>({slot,imageId:id,sha256:hash(p.imageRecord(id))}))};
 if(b.referenceIdentities.some(i=>!i.sha256))throw Error('固定参考图缺少内容指纹');
 edit(p,'acceptance_baseline_frozen',s=>s.baselines.push(b));return copy(b);
}
export function baselineRunOptions(p,baselineId,{actor='agent'}={}){
 const s=state(p),b=s.baselines.find(b=>b.id===baselineId);if(!b)throw Error('固定基准不存在');
 if(b.partition==='acceptance'&&actor!=='human')throw Error('保留验收集由人类在验收面板启动；日常修正请跑开发集');
 if(stable(b.contract)!==stable(contract(p)))throw Error('分类或输入契约已改变，请重新核对约定并建立新基准');
 if(b.conditions&&b.conditions.fingerprint!==freezeConditions(p)?.fingerprint)throw Error('适用条件的含义已改变，请重新核对并固定基准');
 for(const i of [...b.samples.flatMap(u=>u.identities),...b.referenceIdentities])if(hash(p.imageRecord(i.imageId))!==i.sha256)throw Error('固定基准原图或参考内容已改变，不能沿用旧基准');
 if(b.partition==='acceptance'&&!currentAgreement(p))throw Error('请先由人类确认目前验收约定');
 return {baselineId:b.id,baselineActor:actor,autoAdvance:false,units:b.samples.map(u=>({id:u.id,imageIds:copy(u.imageIds),...(u.views?{views:copy(u.views)}:{}),expected:copy(u.expected)}))};
}
const unitStatus=u=>typeof u.execution==='string'?u.execution:u.execution?.status;
const predicted=u=>u.categoryId||u.result?.categoryId;
export function assessBaselineExecution(p,executionId){
 const s=state(p),e=p.data.datasetExecutions?.find(e=>e.id===executionId),b=s.baselines.find(b=>b.id===e?.baselineId);
 if(!b)return null;
 const agreement=s.agreements.find(a=>a.id===e.acceptanceAgreementId),criteria=agreement?.criteria,categories=b.contract.classificationSpec?.categories||[],quality=id=>categories.find(c=>c.id===id)?.quality;
 const byId=new Map((e.units||[]).map(u=>[u.unitId,u])),rows=b.samples.map(sample=>{const u=byId.get(sample.id),expected=sample.expected?.categoryIds?.[0],actual=predicted(u||{}),completed=unitStatus(u||{})==='COMPLETED',evidenceDomain=sample.evidenceDomain||imageEvidenceDomain(p.imageRecord(sample.imageIds?.[0]),p);return {unitId:sample.id,evidenceDomain,expected,actual,completed,matched:completed&&!!expected&&actual===expected,status:unitStatus(u||{}),cycleMs:(u?.cycleTiming?.includes?.includes('durable-save')||e.retention==='durable-unit-records')?u?.cycleTiming?.totalMs:null,recordRef:u?.recordRef||null};});
 const domainSummary=summarizeEvidenceDomains(rows.map(r=>r.evidenceDomain));
 const domainBreakdown=Object.fromEntries(['real_capture','blender_sim','field_live','unspecified'].map(domain=>{const subset=rows.filter(r=>r.evidenceDomain===domain),subLabelled=subset.filter(r=>r.expected),subCompleted=subLabelled.filter(r=>r.completed&&r.actual),subMatched=subCompleted.filter(r=>r.matched);return [domain,{total:subset.length,labelled:subLabelled.length,completed:subCompleted.length,matched:subMatched.length}];}));
 const labelled=rows.filter(r=>r.expected),usable=labelled.filter(r=>r.completed&&r.actual),bad=usable.filter(r=>quality(r.expected)==='bad'),good=usable.filter(r=>quality(r.expected)==='good');
 const rate=(a,n)=>n?a/n:null,miss=rate(bad.filter(r=>quality(r.actual)==='good').length,bad.length),falseReject=rate(good.filter(r=>quality(r.actual)==='bad').length,good.length),mismatch=rate(usable.filter(r=>!r.matched).length,usable.length),faults=(e.units||[]).filter(u=>unitStatus(u)==='FAULT').length,cycle=rows.map(r=>r.cycleMs).filter(Number.isFinite),max=cycle.length?Math.max(...cycle):null;
 const checks=[['漏检率',miss,criteria?.maxMissRate,bad.length],['误剔率',falseReject,criteria?.maxFalseRejectRate,good.length],['分类不一致率',mismatch,criteria?.maxMismatchRate,usable.length],['故障率',rate(faults,e.units?.length),criteria?.maxFaultRate,e.units?.length||0],['最慢主机周期',max,criteria?.maxCycleMs,cycle.length]].map(([label,value,limit,n])=>({label,value,limit,n,status:value==null||limit==null?'NEEDS_DATA':value<=limit?'PASS':'FAIL'}));
 if(b.partition==='acceptance'&&domainSummary.containsSimulation)checks.push({label:'仿真样本隔离',value:domainSummary.counts.blender_sim,limit:0,n:rows.length,status:'FAIL'});
 const complete=['COMPLETED','COMPLETED_WITH_FAULTS'].includes(e.status)&&rows.every(r=>r.status==='FAULT'||r.completed&&r.actual)&&labelled.length===rows.length&&cycle.length===rows.length&&byId.size===rows.length;
 return {executionId:e.id,baselineId:b.id,partition:b.partition,rows,checks,complete,domainSummary,domainBreakdown,containsSimulation:domainSummary.containsSimulation,conditionCoverage:conditionCoverage(b,rows),uncertainty:{missRate:observedRateInterval(bad.filter(r=>quality(r.actual)==='good').length,bad.length),falseRejectRate:observedRateInterval(good.filter(r=>quality(r.actual)==='bad').length,good.length),mismatchRate:observedRateInterval(usable.filter(r=>!r.matched).length,usable.length)},labelled:labelled.length,total:rows.length,status:checks.some(c=>c.status==='FAIL')?'FAIL':complete&&checks.every(c=>c.status==='PASS')&&conditionCoverage(b,rows).every(c=>!c.required||c.status==='OBSERVED')?'PASS':'INCOMPLETE',scope:domainSummary.containsSimulation?'包含 Blender 仿真样本（blender_sim）：可用于光学验证与开发回归，不能替代真实实采保留验收。':'固定样本的观察结果；不等于产线统计保证。主机周期含保存时才可用于含保存的预算。'};
}
export function compareBaselineExecutions(p,beforeId,afterId){
 const before=assessBaselineExecution(p,beforeId),after=assessBaselineExecution(p,afterId);
 if(!before||!after||before.baselineId!==after.baselineId)throw Error('只能比较同一份固定图片与答案基准');
 const old=new Map(before.rows.map(r=>[r.unitId,r]));return {before,after,timeRegressed:after.rows.filter(r=>Number.isFinite(r.cycleMs)&&Number.isFinite(old.get(r.unitId)?.cycleMs)&&after.checks[4].limit!=null&&before.checks[4].limit!=null&&r.cycleMs>after.checks[4].limit&&old.get(r.unitId).cycleMs<=before.checks[4].limit).map(r=>r.unitId),improved:after.rows.filter(r=>r.matched&&!old.get(r.unitId)?.matched).map(r=>r.unitId),regressed:after.rows.filter(r=>!r.matched&&old.get(r.unitId)?.matched).map(r=>r.unitId),unresolved:after.rows.filter(r=>!r.matched&&!old.get(r.unitId)?.matched).map(r=>r.unitId)};
}
export function createAcceptanceCase(p,executionId,unitId){
 const e=p.data.datasetExecutions?.find(e=>e.id===executionId),u=e?.units?.find(u=>u.unitId===unitId);if(!u)throw Error('真实执行记录不存在');
 const existing=state(p).cases.find(c=>c.executionId===executionId&&c.unitId===unitId);if(existing)return copy(existing);
 const c={id:crypto.randomUUID(),at:now(),executionId,unitId,baselineId:e.baselineId||null,schemeFingerprint:e.schemeFingerprint,record:copy(u),schemeSnapshot:copy(e.schemeSnapshot||(e.schemeFingerprint===schemeFingerprint(scheme(p))?scheme(p):null))};
 edit(p,'acceptance_failure_saved',s=>s.cases.push(c));return copy(c);
}
export function acceptanceContext(p,{baselineId,caseId,offset=0,limit=50}={}){
 if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>200)throw Error('分页需要 offset ≥ 0、limit 1–200');
 const s=state(p),b=s.baselines.find(b=>b.id===baselineId),c=s.cases.find(c=>c.id===caseId),exec=(p.data.datasetExecutions||[]).filter(e=>e.baselineId&&(!baselineId||e.baselineId===baselineId));
 return {schema:s.schema,draft:copy(s.draft||{}),agreement:copy(currentAgreement(p)),conditions:copy(acceptanceConditions(p)),questions:acceptanceQuestions(p),baselines:s.baselines.map(b=>({id:b.id,title:b.title,partition:b.partition,samples:b.samples.length,labelled:b.samples.filter(u=>u.expected).length,at:b.at})),...(b?{baseline:{...copy(b),samples:b.partition==='acceptance'?undefined:copy(b.samples.slice(offset,offset+limit)),protected:b.partition==='acceptance',offset}}:{}),case:c?copy(c):null,cases:s.cases.slice(offset,offset+limit).map(c=>({id:c.id,executionId:c.executionId,unitId:c.unitId,baselineId:c.baselineId})),executions:exec.slice(-20).map(e=>({id:e.id,baselineId:e.baselineId,schemeFingerprint:e.schemeFingerprint,status:e.status,processed:e.processed,startedAt:e.startedAt})),scope:'保留验收不是权限沙箱；其他既有图像工具仍可读取原图。已用于调参的图片不能宣称盲测。'};
}
export function validateAcceptanceWorkspace(data){
 const s=data.acceptanceWorkspace;if(s===undefined)return;
 const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v),text=v=>typeof v==='string'&&v.trim().length>0;
 if(!s||s.schema!=='agentcv-project-acceptance-1'||!object(s.assignments)||['baselines','cases','agreements'].some(k=>!Array.isArray(s[k])))throw Error('验收工作区格式错误');
 const checkDraft=(d,complete=false)=>{if(!object(d))throw Error('验收草案格式错误');for(const [k]of acceptanceCriteria){const v=d[k];if(!complete&&(v===null||v===undefined))continue;if(!Number.isFinite(v)||v<0||(k==='maxCycleMs'?v===0:v>1))throw Error('验收门槛格式错误：'+k);}for(const k of ['unitDescription','missingPolicy','faultPolicy','source'])if(d[k]!==undefined&&typeof d[k]!=='string'||complete&&!text(d[k]))throw Error('验收来源或处置说明格式错误');};
 if(s.draft)checkDraft(s.draft);
 for(const a of Object.values(s.assignments))if(!object(a)||!['development','acceptance','unassigned'].includes(a.partition)||typeof a.group!=='string'||typeof a.condition!=='string'||a.conditionIds!==undefined&&(!Array.isArray(a.conditionIds)||a.conditionIds.some(id=>typeof id!=='string')))throw Error('基准图片分组格式错误');
 const agreements=new Set();for(const a of s.agreements){if(!text(a.id)||agreements.has(a.id)||a.actor!=='human'||!object(a.contract)||!Number.isFinite(Date.parse(a.at)))throw Error('人工验收确认记录格式错误');agreements.add(a.id);checkDraft(a.criteria,true);}
 const baselines=new Set();for(const b of s.baselines){
  if(!text(b.id)||baselines.has(b.id)||!['development','acceptance'].includes(b.partition)||!Array.isArray(b.samples)||!b.samples.length||!object(b.contract)||!Array.isArray(b.referenceIdentities))throw Error('固定基准格式错误');baselines.add(b.id);
  const ids=new Set();for(const u of b.samples){if(!text(u.id)||ids.has(u.id)||!Array.isArray(u.imageIds)||!u.imageIds.length||!Array.isArray(u.identities)||u.identities.length!==u.imageIds.length||u.identities.some(i=>!u.imageIds.includes(i.imageId)||!text(i.sha256)))throw Error('固定基准工件身份格式错误');ids.add(u.id);if(u.expected&&(u.expected.provenance?.type!=='human'||u.expected.provenance?.status!=='confirmed'||!text(u.expected.provenance?.ref)||u.expected.categoryIds?.length!==1))throw Error('固定基准答案缺少人工来源');}
 }
 for(const c of s.cases)if(!text(c.id)||!text(c.executionId)||!text(c.unitId)||!object(c.record))throw Error('失败案例缺少真实执行引用');
}
export const projectAcceptanceMethods={acceptanceContext(options){return acceptanceContext(this,options);},proposeAcceptance(draft){return proposeAcceptance(this,draft);},confirmAcceptance(){return confirmAcceptance(this);},assignAcceptanceSample(id,a){return assignAcceptanceSample(this,id,a);},assignAcceptanceSamples(a){return assignAcceptanceSamples(this,a);},freezeAcceptanceBaseline(a){return freezeAcceptanceBaseline(this,a);},baselineRunOptions(id,a){return baselineRunOptions(this,id,a);},createAcceptanceCase(e,u){return createAcceptanceCase(this,e,u);}};
