import {validateProjectScheme} from './scheme-validation.js';
import {schemeFingerprint} from './purpose-compiler.js';
import {auditSchemeUnderstanding,schemeAboutIds} from './semantic-scheme.js';
import {understandingState,referencedUnderstanding,validateUnderstandingContent} from './project-understanding.js';
import {observationStatus} from './semantic-observations.js';
import {currentAgreement,assessBaselineExecution} from './project-acceptance.js';
import {copy,stable,changeToken,text,object,boundedJson} from './understanding-utils.js';
import {immutableJson} from './json-snapshot.js';

const blank=()=>({schema:'agentcv-release-workspace-1',candidates:[],releases:[],deployments:[],observations:[],events:[]});
export const releaseWorkspace=p=>(p.data||p).releaseWorkspace||blank();
const now=()=>new Date().toISOString();
function edit(p,action,fn){p.mutate(action,()=>{p.data.releaseWorkspace??=blank();p.data.releaseWorkspace.changeRevision=(p.data.releaseWorkspace.changeRevision||0)+1;fn(p.data.releaseWorkspace);});}
function plain(v){return JSON.parse(JSON.stringify(v));}
// Archive relocation changes where the same verified unit lives. Its SHA-256,
// execution and unit identity remain part of the release; the local root is not.
export function releaseFingerprint(payload){return changeToken(JSON.parse(JSON.stringify(payload,(key,value)=>key==='recordRef'&&object(value)?Object.fromEntries(Object.entries(value).filter(([k])=>k!=='root')):value)));}
export function environmentIdentity(environment){
 if(!object(environment))throw Error('请先读取实际执行环境');
 const native=environment.native||environment.rust||null,python=environment.python?.version||null,packages=environment.installedPackages||Object.entries(environment.libraries||{}).filter(([,v])=>v.available).map(([name,v])=>({name,version:v.version}));
 if(!python&&!native)throw Error('执行环境没有可核对的 Python 或原生版本');
 return plain({python,native,packages:[...packages].sort((a,b)=>a.name.localeCompare(b.name))});
}
export function releaseReadiness(p,{executionId,environment}={}){
 const scheme=p.purposeScheme||p.data.purposeScheme,basis=schemeFingerprint(scheme),errors=[],add=(code,message)=>errors.push({code,message}),compiled=validateProjectScheme(p,scheme||{}),semantic=auditSchemeUnderstanding(p,scheme||{},{required:true});
 if(!compiled.ok)add('SCHEME_NOT_READY','目前方案仍有编译、来源或含义问题');for(const issue of semantic.errors)add(issue.code,issue.message);
 if((scheme?.operatorGraph?.nodes||[]).some(n=>n?.disabled===true))add('RELEASE_NODE_DISABLED','方案含有测试屏蔽（变灰）节点，正式发布前必须恢复所有节点并完成实算');
 if(understandingState(p).pending)add('UNDERSTANDING_PENDING','还有共同理解修改待核对，请先采用或退回');
 const content=understandingState(p).current?.content;
 let required=[];if(content&&scheme?.understanding)try{required=referencedUnderstanding(content,schemeAboutIds(scheme));}catch(e){add('MEANING_MISSING',e.message);}
 const unresolved=required.filter(e=>e.state==='unresolved'||e.kind==='questions');if(unresolved.length)add('UNRESOLVED_MEANING','仍未弄清楚：'+unresolved.map(e=>e.name).join('、'));
 const observations=understandingState(p).observations,requiredObjects=required.filter(e=>e.kind==='objects');
 for(const entry of requiredObjects){const reviewed=observations.filter(o=>o.aboutId===entry.id&&o.evidence.kind==='artifact'&&observationStatus(p,o)==='REVIEWED'&&['visible','estimated'].includes(o.kind));if(!reviewed.length)add('OBJECT_IDENTITY_NOT_REVIEWED','还没对照实算图像核对「'+entry.name+'」的身份');}
 const agreement=currentAgreement(p);if(!agreement)add('AGREEMENT_NOT_CONFIRMED','目前输入、分类、适用条件与验收约定尚未由人类核对');
 const executions=(p.data.datasetExecutions||[]).filter(e=>e.schemeFingerprint===basis),execution=executionId?executions.find(e=>e.id===executionId):executions.findLast(e=>p.data.acceptanceWorkspace?.baselines?.find(b=>b.id===e.baselineId)?.partition==='acceptance');
 const assessment=execution?assessBaselineExecution(p,execution.id):null;
 if(assessment?.containsSimulation)add('SIMULATION_DOMAIN_NOT_ALLOWED_FOR_RELEASE','保留验收包含 Blender 仿真样本（blender_sim）；仿真验证不能替代真实实采验收，请使用纯 real_capture 样本完成保留验收');
 if(!execution||assessment?.partition!=='acceptance'||assessment.status!=='PASS'||!assessment.complete||execution.acceptanceAgreementId!==agreement?.id)add('HELD_OUT_ACCEPTANCE_NOT_PASSED','需要目前方案、目前约定的保留验收实算通过，并保留完整来源');
 if(execution&&!execution.units.every(u=>u.recordRef?.sha256&&u.archive?.status!=='PENDING'))add('ACCEPTANCE_NOT_DURABLE','验收的单件记录尚未全部完成保存');
 if(execution&&(!execution.units.length||!execution.units.every(u=>u.evidenceReady===true)))add('ACCEPTANCE_EVIDENCE_INCOMPLETE','验收的真实产物与逐步处理依据尚未全部齐备');
 if(!execution?.schemeSnapshot||schemeFingerprint(execution.schemeSnapshot)!==basis)add('ACCEPTANCE_SCHEME_MISSING','验收执行缺少一致的完整方案');
 const referenceIdentities=Object.entries(scheme?.execution?.referenceInputs||{}).map(([slot,id])=>{const image=p.imageRecord?.(id)||p.data.images.find(i=>i.id===id);return {slot,imageId:id,sha256:image?.contentSha256||image?.assetRef?.sha256||image?.sha256||null};});
 if(referenceIdentities.some(i=>!i.sha256))add('REFERENCE_IDENTITY_MISSING','固定参考图缺少内容身份');
 let runtime=null;try{runtime=environmentIdentity(environment);}catch(e){add('ENVIRONMENT_NOT_OBSERVED',e.message);}
 return {ready:!errors.length,errors,schemeFingerprint:basis,executionId:execution?.id||null,assessment,agreement:copy(agreement),referenceIdentities,runtime,assumptions:required.filter(e=>e.state==='assumed').map(e=>({id:e.id,name:e.name,description:e.description})),scope:'软件发布检查；设备触发、相机、PLC与致动仍需独立现场观测。'};
}
export function prepareRelease(p,{name,executionId,environment}={}){
 text(name,'发布名称',300);const readiness=releaseReadiness(p,{executionId,environment});if(!readiness.ready){const error=Error('发布前还有需要核对的内容');error.code='RELEASE_NOT_READY';error.errors=readiness.errors;throw error;}
 const current=understandingState(p).current,execution=p.data.datasetExecutions.find(e=>e.id===readiness.executionId),payload=plain({schema:'agentcv-release-definition-1',name,createdAt:now(),scheme:copy(p.purposeScheme),understanding:copy(current),agreement:readiness.agreement,acceptance:{executionId:execution.id,baseline:copy(p.data.acceptanceWorkspace.baselines.find(b=>b.id===execution.baselineId)),assessment:readiness.assessment,units:copy(execution.units)},referenceIdentities:readiness.referenceIdentities,resourceIdentities:copy(p.purposeScheme.execution.resourceInputs||{}),environment:readiness.runtime,assumptions:readiness.assumptions,observations:copy(understandingState(p).observations.filter(o=>observationStatus(p,o)==='REVIEWED'))});
 const candidate={id:crypto.randomUUID(),fingerprint:releaseFingerprint(payload),payload,status:'PENDING_REVIEW',at:now()};edit(p,'release_candidate_prepared',s=>s.candidates.push(immutableJson(candidate)));return copy(candidate);
}
export function publishRelease(p,candidateId,{environment}={}){
 const candidate=releaseWorkspace(p).candidates.find(c=>c.id===candidateId);if(!candidate||candidate.fingerprint!==releaseFingerprint(candidate.payload))throw Error('发布候选不存在或内容已改变');
 const readiness=releaseReadiness(p,{executionId:candidate.payload.acceptance.executionId,environment});if(!readiness.ready||readiness.schemeFingerprint!==schemeFingerprint(candidate.payload.scheme)||stable(readiness.runtime)!==stable(candidate.payload.environment)||candidate.payload.understanding.fingerprint!==understandingState(p).current?.fingerprint)throw Error('方案、共同理解、验收或执行环境已改变，请重新准备发布');
 const release={id:crypto.randomUUID(),candidateId,fingerprint:candidate.fingerprint,payload:copy(candidate.payload),status:'PUBLISHED',actor:'human',at:now(),scope:'这份软件方案已由人类核对发布，现场设备与产线效果另行验收。'};
 edit(p,'release_published',s=>s.releases.push(immutableJson(release)));return copy(release);
}
export function releaseContext(p){const s=releaseWorkspace(p);return {schema:s.schema,candidates:s.candidates.map(c=>({id:c.id,name:c.payload.name,at:c.at,fingerprint:c.fingerprint})),releases:s.releases.map(r=>({id:r.id,name:r.payload.name,schemeFingerprint:schemeFingerprint(r.payload.scheme),at:r.at,fingerprint:r.fingerprint})),deployments:copy(s.deployments),observations:copy(s.observations.slice(-100)),events:copy(s.events.slice(-50)),scope:'软件发布、部署登记与现场验收分开；未登记真实设备观测不会显示现场通过。'};}
function sameReleasedInputs(p,release){
 if(schemeFingerprint(p.purposeScheme)!==schemeFingerprint(release.payload.scheme))throw Error('目前方案与指定发布不同；请先载入并核对该版本');
 for(const ref of release.payload.referenceIdentities){const image=p.imageRecord(ref.imageId);if((image?.contentSha256||image?.assetRef?.sha256||image?.sha256)!==ref.sha256)throw Error('固定参考图与发布内容不同');}
 if(auditSchemeUnderstanding(p,p.purposeScheme,{required:true}).status!=='BOUND')throw Error('共同理解与发布方案不一致');
}
export function registerDeployment(p,{releaseId,target,environment,device,monitoring}={}){
 const release=releaseWorkspace(p).releases.find(r=>r.id===releaseId);if(!release)throw Error('请选已发布的软件版本');sameReleasedInputs(p,release);text(target,'部署位置',1000);
 if(stable(environmentIdentity(environment))!==stable(release.payload.environment))throw Error('目标执行环境与发布环境不同，请先完成同版回归及重新发布');
 if(!object(device)||!['triggerToDecision','triggerToOutput','triggerToActuation'].includes(device.scope)||!Number.isFinite(device.maxMs)||device.maxMs<=0)throw Error('请约定现场计时起终点与上限');
 for(const k of ['camera','trigger','output','faultAction','source'])text(device[k],k,4000);
 if(!object(monitoring)||!Number.isSafeInteger(monitoring.windowSize)||monitoring.windowSize<1||monitoring.windowSize>1000000||!Number.isFinite(monitoring.maxFaultRate)||monitoring.maxFaultRate<0||monitoring.maxFaultRate>1)throw Error('现场监测需有明确样本窗及故障率上限');
 for(const k of ['maxMissRate','maxFalseRejectRate'])if(monitoring[k]!==undefined&&(!Number.isFinite(monitoring[k])||monitoring[k]<0||monitoring[k]>1))throw Error('现场品质率上限无效');
 const deployment={id:crypto.randomUUID(),releaseId,target,environment:environmentIdentity(environment),device:copy(device),monitoring:copy(monitoring),actor:'human',at:now(),status:'REGISTERED_NOT_FIELD_VERIFIED'};
 edit(p,'deployment_registered',s=>s.deployments.push(immutableJson(deployment)));return copy(deployment);
}
export function recordFieldObservation(p,input){
 const deployment=releaseWorkspace(p).deployments.find(d=>d.id===input.deploymentId);if(!deployment)throw Error('部署登记不存在');
 const release=releaseWorkspace(p).releases.find(r=>r.id===deployment.releaseId);sameReleasedInputs(p,release);
 const execution=p.data.datasetExecutions?.find(e=>e.id===input.executionId),unit=execution?.units?.find(u=>u.unitId===input.unitId);
 if(!unit||execution.schemeFingerprint!==schemeFingerprint(release.payload.scheme)||!unit.recordRef?.sha256)throw Error('现场观测需引用此发布方案的一件已保存检测');
 if(input.timingScope!==deployment.device.scope)throw Error('现场计时范围与约定不一致');
 text(input.measurementSource,'设备时间来源',4000);if(!Number.isFinite(input.totalMs)||input.totalMs<0)throw Error('请保存真实非负的设备实测耗时');
 if(!Array.isArray(input.conditionIds)||input.conditionIds.some(id=>!release.payload.understanding.content.conditions.some(c=>c.id===id)))throw Error('现场条件不在此发布的适用范围');
 const record={id:crypto.randomUUID(),deploymentId:deployment.id,releaseId:release.id,executionId:execution.id,unitId:unit.unitId,recordRef:copy(unit.recordRef),categoryId:unit.result?.categoryId||null,quality:unit.result?.quality||release.payload.scheme.classificationSpec.categories.find(c=>c.id===unit.result?.categoryId)?.quality||null,executionStatus:typeof unit.execution==='string'?unit.execution:unit.execution?.status,expected:copy(unit.regression?.expected||null),conditionIds:copy(input.conditionIds),conditionChange:String(input.conditionChange||'').slice(0,4000),totalMs:input.totalMs,timingScope:input.timingScope,measurementSource:input.measurementSource,note:String(input.note||'').slice(0,8000),actor:'human',at:now()};
 const existing=releaseWorkspace(p).observations.find(o=>o.deploymentId===deployment.id&&o.executionId===execution.id&&o.unitId===unit.unitId);if(existing)throw Error('此单件已有现场观测，保留原记录，不重复计入样本窗');
 edit(p,'field_observation_recorded',s=>s.observations.push(immutableJson(record)));return copy(record);
}
export function deploymentHealth(p,deploymentId){
 const s=releaseWorkspace(p),d=s.deployments.find(d=>d.id===deploymentId);if(!d)throw Error('部署不存在');const release=s.releases.find(r=>r.id===d.releaseId),rows=s.observations.filter(o=>o.deploymentId===d.id&&o.releaseId===d.releaseId).slice(-d.monitoring.windowSize),alerts=[],rate=(n,total)=>total?n/total:null,faults=rows.filter(o=>o.executionStatus==='FAULT').length,overruns=rows.filter(o=>o.totalMs>d.device.maxMs).length,quality=id=>release.payload.scheme.classificationSpec.categories.find(c=>c.id===id)?.quality,bad=rows.filter(o=>o.executionStatus==='COMPLETED'&&quality(o.expected?.[0])==='bad'),good=rows.filter(o=>o.executionStatus==='COMPLETED'&&quality(o.expected?.[0])==='good'),miss=rate(bad.filter(o=>o.quality==='good').length,bad.length),falseReject=rate(good.filter(o=>o.quality==='bad').length,good.length);
 if(rows.some(o=>o.conditionChange))alerts.push({code:'CONDITIONS_CHANGED',message:'现场条件出现原约定之外的变化，需重新评估适用范围'});
 if(schemeFingerprint(p.purposeScheme)!==schemeFingerprint(release.payload.scheme)||!auditSchemeUnderstanding(p,p.purposeScheme).ok)alerts.push({code:'DEPLOYMENT_DEFINITION_CHANGED',message:'目前工作方案或检测含义与部署版本不同，请核对实际启用版本'});
 if(overruns)alerts.push({code:'DEVICE_TIMING_EXCEEDED',message:`${overruns} 件超过设备时限`});if(rows.length&&faults/rows.length>d.monitoring.maxFaultRate)alerts.push({code:'FAULT_RATE_DRIFT',message:'现场故障率超过约定'});
 if(miss!==null&&d.monitoring.maxMissRate!==undefined&&miss>d.monitoring.maxMissRate)alerts.push({code:'MISS_RATE_DRIFT',message:'有人工答案的现场样本漏检率超过约定'});if(falseReject!==null&&d.monitoring.maxFalseRejectRate!==undefined&&falseReject>d.monitoring.maxFalseRejectRate)alerts.push({code:'FALSE_REJECT_DRIFT',message:'有人工答案的现场样本误剔率超过约定'});
 const required=release.payload.understanding.content.conditions.filter(c=>c.requiredForAcceptance),missing=required.filter(c=>!rows.some(o=>o.conditionIds.includes(c.id))).map(c=>({id:c.id,name:c.name}));
 return {deploymentId:d.id,status:alerts.length?'ATTENTION_REQUIRED':!rows.length?'NO_FIELD_DATA':rows.length<d.monitoring.windowSize||missing.length?'NEEDS_MORE_FIELD_DATA':'OBSERVED_WITHIN_LIMITS',samples:rows.length,windowSize:d.monitoring.windowSize,maxMs:rows.length?rows.reduce((max,row)=>Math.max(max,row.totalMs),0):null,faultRate:rate(faults,rows.length),missRate:miss,falseRejectRate:falseReject,missingConditions:missing,alerts,scope:'只描述已保存的现场观测。无人工答案不计品质率；未测设备、缺条件或样本不足不宣称现场通过。'};
}
export function rollbackDeployment(p,{deploymentId,releaseId,reason,environment}={}){
 const state=releaseWorkspace(p),deployment=state.deployments.find(d=>d.id===deploymentId),release=state.releases.find(r=>r.id===releaseId);if(!deployment||!release)throw Error('请指定真实部署与已发布的回退版本');text(reason,'回退理由');
 if(stable(environmentIdentity(environment))!==stable(release.payload.environment))throw Error('目前环境与回退版本不同，不能直接回退');
 for(const ref of release.payload.referenceIdentities){const image=p.imageRecord(ref.imageId);if((image?.contentSha256||image?.assetRef?.sha256||image?.sha256)!==ref.sha256)throw Error('回退版本所需参考图缺失或内容不同');}
 const preflight=validateProjectScheme(p,release.payload.scheme);if(!preflight.ok)throw Error('回退方案无法通过目前含义与资产检查；未更改目前方案');
 p.setPurposeScheme(copy(release.payload.scheme));
 const event={id:crypto.randomUUID(),type:'rollback',deploymentId,fromReleaseId:deployment.releaseId,toReleaseId:releaseId,reason,actor:'human',at:now()};edit(p,'deployment_rolled_back',s=>{s.events.push(immutableJson(event));s.deployments=s.deployments.map(d=>d.id===deploymentId?immutableJson({...d,releaseId,status:'ROLLED_BACK_RECHECK_FIELD'}):d);});return copy(event);
}
export function validateReleaseWorkspace(data){
 const s=data.releaseWorkspace;if(s===undefined)return;boundedJson(s,'发布与现场记录',24*1024*1024);if(s.schema!=='agentcv-release-workspace-1'||['candidates','releases','deployments','observations','events'].some(k=>!Array.isArray(s[k])))throw Error('发布工作区格式无效');
 for(const r of [...s.candidates,...s.releases]){if(!r.id||r.fingerprint!==releaseFingerprint(r.payload)||r.payload.schema!=='agentcv-release-definition-1')throw Error('发布内容身份不一致');validateUnderstandingContent(r.payload.understanding.content);if(r.status==='PUBLISHED'&&r.actor!=='human')throw Error('发布缺少人类采用');}
 const releases=new Set(s.releases.map(r=>r.id)),deployments=new Set(s.deployments.map(d=>d.id));for(const d of s.deployments)if(d.actor!=='human'||!releases.has(d.releaseId))throw Error('部署没有已发布版本');for(const o of s.observations)if(o.actor!=='human'||!deployments.has(o.deploymentId)||!releases.has(o.releaseId)||!o.recordRef?.sha256||!Number.isFinite(o.totalMs))throw Error('现场观测来源不完整');
 for(const key of ['candidates','releases','deployments','observations','events'])s[key]=s[key].map(immutableJson);
}
export function currentReleaseState(p){const scheme=p.purposeScheme||(p.data||p).purposeScheme,basis=schemeFingerprint(scheme),r=releaseWorkspace(p).releases.findLast(r=>schemeFingerprint(r.payload.scheme)===basis);return r?auditSchemeUnderstanding(p,scheme).ok?{status:'PUBLISHED',id:r.id,label:'软件已发布，现场另行核对'}:{status:'STALE',id:r.id,label:'检测含义已改变，发布需重新核对'}:{status:'NOT_RELEASED',label:'未发布'};}
export function releasedDelivery(p,delivery){return currentReleaseState(p).status==='PUBLISHED'?{...delivery,state:'SOFTWARE_RELEASED',label:'软件方案已发布，现场另行核对',delivered:true,reason:'已保存人类核对的软件发布版本；不代表设备或产线验收。'}:delivery;}
export async function releasePackageProject(p,releaseId){
 const release=releaseWorkspace(p).releases.find(r=>r.id===releaseId);if(!release)throw Error('已发布版本不存在');sameReleasedInputs(p,release);const epoch=p.epoch,data=p.data;
 const acceptance=release.payload.acceptance,ids=new Set([...acceptance.baseline.samples.flatMap(s=>s.imageIds),...release.payload.referenceIdentities.map(r=>r.imageId),...release.payload.observations.flatMap(o=>o.evidence.images?.map(i=>i.imageId)||[])]),images=[];
 for(const id of ids){const image=p.imageRecord(id);if(!image)throw Error('发布包需要的原图不存在');const dataURL=await p.readImageAsset(id);if(p.epoch!==epoch||p.data!==data)throw Error('项目已改变，停止准备发布包');images.push({...copy(image),dataURL});}
 const execution=p.data.datasetExecutions.find(e=>e.id===acceptance.executionId);if(!execution)throw Error('发布验收记录不在目前项目');
 const understanding=copy(understandingState(p)),revision=release.payload.understanding.revision;understanding.history=understanding.history.slice(0,revision);understanding.current=copy(release.payload.understanding);understanding.revision=revision;understanding.pending=null;understanding.observations=copy(release.payload.observations);
 const saved=plain({schema:p.data.schema,name:release.payload.name,images,activeId:images[0]?.id||null,config:copy(p.data.config),events:[],chat:[],workflow:copy(p.data.workflow),purposeScheme:copy(release.payload.scheme),understanding,resourceAssets:copy((p.data.resourceAssets||[]).filter(a=>Object.values(release.payload.resourceIdentities).some(r=>r.sha256===a.sha256))),acceptanceWorkspace:{schema:'agentcv-project-acceptance-1',draft:copy(release.payload.agreement.criteria),agreements:[copy(release.payload.agreement)],assignments:Object.fromEntries(acceptance.baseline.samples.flatMap(s=>s.imageIds.map(id=>[id,{partition:'acceptance',group:s.group,condition:s.condition,conditionIds:s.conditionIds||[]}]))),baselines:[copy(acceptance.baseline)],cases:[]},datasetExecutions:[copy(execution)],algorithmRuns:copy((p.data.algorithmRuns||[]).filter(r=>release.payload.observations.some(o=>o.evidence.runId===r.runId))),releaseWorkspace:{...blank(),releases:[copy(release)]},releasePackage:{schema:'agentcv-release-package-1',releaseId:release.id,fingerprint:release.fingerprint,environment:copy(release.payload.environment)}});
 return saved;
}
