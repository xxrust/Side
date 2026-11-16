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
 if(!object(environment))throw Error('請先讀取實際執行環境');
 const native=environment.native||environment.rust||null,python=environment.python?.version||null,packages=environment.installedPackages||Object.entries(environment.libraries||{}).filter(([,v])=>v.available).map(([name,v])=>({name,version:v.version}));
 if(!python&&!native)throw Error('執行環境沒有可核對的 Python 或原生版本');
 return plain({python,native,packages:[...packages].sort((a,b)=>a.name.localeCompare(b.name))});
}
export function releaseReadiness(p,{executionId,environment}={}){
 const scheme=p.purposeScheme||p.data.purposeScheme,basis=schemeFingerprint(scheme),errors=[],add=(code,message)=>errors.push({code,message}),compiled=validateProjectScheme(p,scheme||{}),semantic=auditSchemeUnderstanding(p,scheme||{},{required:true});
 if(!compiled.ok)add('SCHEME_NOT_READY','目前方案仍有編譯、來源或含義問題');for(const issue of semantic.errors)add(issue.code,issue.message);
 if(understandingState(p).pending)add('UNDERSTANDING_PENDING','還有共同理解修改待核對，請先採用或退回');
 const content=understandingState(p).current?.content;
 let required=[];if(content&&scheme?.understanding)try{required=referencedUnderstanding(content,schemeAboutIds(scheme));}catch(e){add('MEANING_MISSING',e.message);}
 const unresolved=required.filter(e=>e.state==='unresolved'||e.kind==='questions');if(unresolved.length)add('UNRESOLVED_MEANING','仍未弄清楚：'+unresolved.map(e=>e.name).join('、'));
 const observations=understandingState(p).observations,requiredObjects=required.filter(e=>e.kind==='objects');
 for(const entry of requiredObjects){const reviewed=observations.filter(o=>o.aboutId===entry.id&&o.evidence.kind==='artifact'&&observationStatus(p,o)==='REVIEWED'&&['visible','estimated'].includes(o.kind));if(!reviewed.length)add('OBJECT_IDENTITY_NOT_REVIEWED','還沒對照實算圖像核對「'+entry.name+'」的身份');}
 const agreement=currentAgreement(p);if(!agreement)add('AGREEMENT_NOT_CONFIRMED','目前輸入、分類、適用條件與驗收約定尚未由人類核對');
 const executions=(p.data.datasetExecutions||[]).filter(e=>e.schemeFingerprint===basis),execution=executionId?executions.find(e=>e.id===executionId):executions.findLast(e=>p.data.acceptanceWorkspace?.baselines?.find(b=>b.id===e.baselineId)?.partition==='acceptance');
 const assessment=execution?assessBaselineExecution(p,execution.id):null;
 if(!execution||assessment?.partition!=='acceptance'||assessment.status!=='PASS'||!assessment.complete||execution.acceptanceAgreementId!==agreement?.id)add('HELD_OUT_ACCEPTANCE_NOT_PASSED','需要目前方案、目前約定的保留驗收實算通過，並保留完整來源');
 if(execution&&!execution.units.every(u=>u.recordRef?.sha256&&u.archive?.status!=='PENDING'))add('ACCEPTANCE_NOT_DURABLE','驗收的單件紀錄尚未全部完成保存');
 if(execution&&(!execution.units.length||!execution.units.every(u=>u.evidenceReady===true)))add('ACCEPTANCE_EVIDENCE_INCOMPLETE','驗收的真實產物與逐步處理依據尚未全部齊備');
 if(!execution?.schemeSnapshot||schemeFingerprint(execution.schemeSnapshot)!==basis)add('ACCEPTANCE_SCHEME_MISSING','驗收執行缺少一致的完整方案');
 const referenceIdentities=Object.entries(scheme?.execution?.referenceInputs||{}).map(([slot,id])=>{const image=p.imageRecord?.(id)||p.data.images.find(i=>i.id===id);return {slot,imageId:id,sha256:image?.contentSha256||image?.assetRef?.sha256||image?.sha256||null};});
 if(referenceIdentities.some(i=>!i.sha256))add('REFERENCE_IDENTITY_MISSING','固定參考圖缺少內容身份');
 let runtime=null;try{runtime=environmentIdentity(environment);}catch(e){add('ENVIRONMENT_NOT_OBSERVED',e.message);}
 return {ready:!errors.length,errors,schemeFingerprint:basis,executionId:execution?.id||null,assessment,agreement:copy(agreement),referenceIdentities,runtime,assumptions:required.filter(e=>e.state==='assumed').map(e=>({id:e.id,name:e.name,description:e.description})),scope:'軟體發布檢查；設備觸發、相機、PLC與致動仍需獨立現場觀測。'};
}
export function prepareRelease(p,{name,executionId,environment}={}){
 text(name,'發布名稱',300);const readiness=releaseReadiness(p,{executionId,environment});if(!readiness.ready){const error=Error('發布前還有需要核對的內容');error.code='RELEASE_NOT_READY';error.errors=readiness.errors;throw error;}
 const current=understandingState(p).current,execution=p.data.datasetExecutions.find(e=>e.id===readiness.executionId),payload=plain({schema:'agentcv-release-definition-1',name,createdAt:now(),scheme:copy(p.purposeScheme),understanding:copy(current),agreement:readiness.agreement,acceptance:{executionId:execution.id,baseline:copy(p.data.acceptanceWorkspace.baselines.find(b=>b.id===execution.baselineId)),assessment:readiness.assessment,units:copy(execution.units)},referenceIdentities:readiness.referenceIdentities,resourceIdentities:copy(p.purposeScheme.execution.resourceInputs||{}),environment:readiness.runtime,assumptions:readiness.assumptions,observations:copy(understandingState(p).observations.filter(o=>observationStatus(p,o)==='REVIEWED'))});
 const candidate={id:crypto.randomUUID(),fingerprint:releaseFingerprint(payload),payload,status:'PENDING_REVIEW',at:now()};edit(p,'release_candidate_prepared',s=>s.candidates.push(immutableJson(candidate)));return copy(candidate);
}
export function publishRelease(p,candidateId,{environment}={}){
 const candidate=releaseWorkspace(p).candidates.find(c=>c.id===candidateId);if(!candidate||candidate.fingerprint!==releaseFingerprint(candidate.payload))throw Error('發布候選不存在或內容已改變');
 const readiness=releaseReadiness(p,{executionId:candidate.payload.acceptance.executionId,environment});if(!readiness.ready||readiness.schemeFingerprint!==schemeFingerprint(candidate.payload.scheme)||stable(readiness.runtime)!==stable(candidate.payload.environment)||candidate.payload.understanding.fingerprint!==understandingState(p).current?.fingerprint)throw Error('方案、共同理解、驗收或執行環境已改變，請重新準備發布');
 const release={id:crypto.randomUUID(),candidateId,fingerprint:candidate.fingerprint,payload:copy(candidate.payload),status:'PUBLISHED',actor:'human',at:now(),scope:'這份軟體方案已由人類核對發布，現場設備與產線效果另行驗收。'};
 edit(p,'release_published',s=>s.releases.push(immutableJson(release)));return copy(release);
}
export function releaseContext(p){const s=releaseWorkspace(p);return {schema:s.schema,candidates:s.candidates.map(c=>({id:c.id,name:c.payload.name,at:c.at,fingerprint:c.fingerprint})),releases:s.releases.map(r=>({id:r.id,name:r.payload.name,schemeFingerprint:schemeFingerprint(r.payload.scheme),at:r.at,fingerprint:r.fingerprint})),deployments:copy(s.deployments),observations:copy(s.observations.slice(-100)),events:copy(s.events.slice(-50)),scope:'軟體發布、部署登記與現場驗收分開；未登記真實設備觀測不會顯示現場通過。'};}
function sameReleasedInputs(p,release){
 if(schemeFingerprint(p.purposeScheme)!==schemeFingerprint(release.payload.scheme))throw Error('目前方案與指定發布不同；請先載入並核對該版本');
 for(const ref of release.payload.referenceIdentities){const image=p.imageRecord(ref.imageId);if((image?.contentSha256||image?.assetRef?.sha256||image?.sha256)!==ref.sha256)throw Error('固定參考圖與發布內容不同');}
 if(auditSchemeUnderstanding(p,p.purposeScheme,{required:true}).status!=='BOUND')throw Error('共同理解與發布方案不一致');
}
export function registerDeployment(p,{releaseId,target,environment,device,monitoring}={}){
 const release=releaseWorkspace(p).releases.find(r=>r.id===releaseId);if(!release)throw Error('請選已發布的軟體版本');sameReleasedInputs(p,release);text(target,'部署位置',1000);
 if(stable(environmentIdentity(environment))!==stable(release.payload.environment))throw Error('目標執行環境與發布環境不同，請先完成同版回歸及重新發布');
 if(!object(device)||!['triggerToDecision','triggerToOutput','triggerToActuation'].includes(device.scope)||!Number.isFinite(device.maxMs)||device.maxMs<=0)throw Error('請約定現場計時起終點與上限');
 for(const k of ['camera','trigger','output','faultAction','source'])text(device[k],k,4000);
 if(!object(monitoring)||!Number.isSafeInteger(monitoring.windowSize)||monitoring.windowSize<1||monitoring.windowSize>1000000||!Number.isFinite(monitoring.maxFaultRate)||monitoring.maxFaultRate<0||monitoring.maxFaultRate>1)throw Error('現場監測需有明確樣本窗及故障率上限');
 for(const k of ['maxMissRate','maxFalseRejectRate'])if(monitoring[k]!==undefined&&(!Number.isFinite(monitoring[k])||monitoring[k]<0||monitoring[k]>1))throw Error('現場品質率上限無效');
 const deployment={id:crypto.randomUUID(),releaseId,target,environment:environmentIdentity(environment),device:copy(device),monitoring:copy(monitoring),actor:'human',at:now(),status:'REGISTERED_NOT_FIELD_VERIFIED'};
 edit(p,'deployment_registered',s=>s.deployments.push(immutableJson(deployment)));return copy(deployment);
}
export function recordFieldObservation(p,input){
 const deployment=releaseWorkspace(p).deployments.find(d=>d.id===input.deploymentId);if(!deployment)throw Error('部署登記不存在');
 const release=releaseWorkspace(p).releases.find(r=>r.id===deployment.releaseId);sameReleasedInputs(p,release);
 const execution=p.data.datasetExecutions?.find(e=>e.id===input.executionId),unit=execution?.units?.find(u=>u.unitId===input.unitId);
 if(!unit||execution.schemeFingerprint!==schemeFingerprint(release.payload.scheme)||!unit.recordRef?.sha256)throw Error('現場觀測需引用此發布方案的一件已保存檢測');
 if(input.timingScope!==deployment.device.scope)throw Error('現場計時範圍與約定不一致');
 text(input.measurementSource,'設備時間來源',4000);if(!Number.isFinite(input.totalMs)||input.totalMs<0)throw Error('請保存真實非負的設備實測耗時');
 if(!Array.isArray(input.conditionIds)||input.conditionIds.some(id=>!release.payload.understanding.content.conditions.some(c=>c.id===id)))throw Error('現場條件不在此發布的適用範圍');
 const record={id:crypto.randomUUID(),deploymentId:deployment.id,releaseId:release.id,executionId:execution.id,unitId:unit.unitId,recordRef:copy(unit.recordRef),categoryId:unit.result?.categoryId||null,quality:unit.result?.quality||release.payload.scheme.classificationSpec.categories.find(c=>c.id===unit.result?.categoryId)?.quality||null,executionStatus:typeof unit.execution==='string'?unit.execution:unit.execution?.status,expected:copy(unit.regression?.expected||null),conditionIds:copy(input.conditionIds),conditionChange:String(input.conditionChange||'').slice(0,4000),totalMs:input.totalMs,timingScope:input.timingScope,measurementSource:input.measurementSource,note:String(input.note||'').slice(0,8000),actor:'human',at:now()};
 const existing=releaseWorkspace(p).observations.find(o=>o.deploymentId===deployment.id&&o.executionId===execution.id&&o.unitId===unit.unitId);if(existing)throw Error('此單件已有現場觀測，保留原記錄，不重複計入樣本窗');
 edit(p,'field_observation_recorded',s=>s.observations.push(immutableJson(record)));return copy(record);
}
export function deploymentHealth(p,deploymentId){
 const s=releaseWorkspace(p),d=s.deployments.find(d=>d.id===deploymentId);if(!d)throw Error('部署不存在');const release=s.releases.find(r=>r.id===d.releaseId),rows=s.observations.filter(o=>o.deploymentId===d.id&&o.releaseId===d.releaseId).slice(-d.monitoring.windowSize),alerts=[],rate=(n,total)=>total?n/total:null,faults=rows.filter(o=>o.executionStatus==='FAULT').length,overruns=rows.filter(o=>o.totalMs>d.device.maxMs).length,quality=id=>release.payload.scheme.classificationSpec.categories.find(c=>c.id===id)?.quality,bad=rows.filter(o=>o.executionStatus==='COMPLETED'&&quality(o.expected?.[0])==='bad'),good=rows.filter(o=>o.executionStatus==='COMPLETED'&&quality(o.expected?.[0])==='good'),miss=rate(bad.filter(o=>o.quality==='good').length,bad.length),falseReject=rate(good.filter(o=>o.quality==='bad').length,good.length);
 if(rows.some(o=>o.conditionChange))alerts.push({code:'CONDITIONS_CHANGED',message:'現場條件出現原約定之外的變化，需重新評估適用範圍'});
 if(schemeFingerprint(p.purposeScheme)!==schemeFingerprint(release.payload.scheme)||!auditSchemeUnderstanding(p,p.purposeScheme).ok)alerts.push({code:'DEPLOYMENT_DEFINITION_CHANGED',message:'目前工作方案或檢測含義與部署版本不同，請核對實際啟用版本'});
 if(overruns)alerts.push({code:'DEVICE_TIMING_EXCEEDED',message:`${overruns} 件超過設備時限`});if(rows.length&&faults/rows.length>d.monitoring.maxFaultRate)alerts.push({code:'FAULT_RATE_DRIFT',message:'現場故障率超過約定'});
 if(miss!==null&&d.monitoring.maxMissRate!==undefined&&miss>d.monitoring.maxMissRate)alerts.push({code:'MISS_RATE_DRIFT',message:'有人工答案的現場樣本漏檢率超過約定'});if(falseReject!==null&&d.monitoring.maxFalseRejectRate!==undefined&&falseReject>d.monitoring.maxFalseRejectRate)alerts.push({code:'FALSE_REJECT_DRIFT',message:'有人工答案的現場樣本誤剔率超過約定'});
 const required=release.payload.understanding.content.conditions.filter(c=>c.requiredForAcceptance),missing=required.filter(c=>!rows.some(o=>o.conditionIds.includes(c.id))).map(c=>({id:c.id,name:c.name}));
 return {deploymentId:d.id,status:alerts.length?'ATTENTION_REQUIRED':!rows.length?'NO_FIELD_DATA':rows.length<d.monitoring.windowSize||missing.length?'NEEDS_MORE_FIELD_DATA':'OBSERVED_WITHIN_LIMITS',samples:rows.length,windowSize:d.monitoring.windowSize,maxMs:rows.length?rows.reduce((max,row)=>Math.max(max,row.totalMs),0):null,faultRate:rate(faults,rows.length),missRate:miss,falseRejectRate:falseReject,missingConditions:missing,alerts,scope:'只描述已保存的現場觀測。無人工答案不計品質率；未測設備、缺條件或樣本不足不宣稱現場通過。'};
}
export function rollbackDeployment(p,{deploymentId,releaseId,reason,environment}={}){
 const state=releaseWorkspace(p),deployment=state.deployments.find(d=>d.id===deploymentId),release=state.releases.find(r=>r.id===releaseId);if(!deployment||!release)throw Error('請指定真實部署與已發布的回退版本');text(reason,'回退理由');
 if(stable(environmentIdentity(environment))!==stable(release.payload.environment))throw Error('目前環境與回退版本不同，不能直接回退');
 for(const ref of release.payload.referenceIdentities){const image=p.imageRecord(ref.imageId);if((image?.contentSha256||image?.assetRef?.sha256||image?.sha256)!==ref.sha256)throw Error('回退版本所需參考圖缺失或內容不同');}
 const preflight=validateProjectScheme(p,release.payload.scheme);if(!preflight.ok)throw Error('回退方案無法通過目前含義與資產檢查；未更改目前方案');
 p.setPurposeScheme(copy(release.payload.scheme));
 const event={id:crypto.randomUUID(),type:'rollback',deploymentId,fromReleaseId:deployment.releaseId,toReleaseId:releaseId,reason,actor:'human',at:now()};edit(p,'deployment_rolled_back',s=>{s.events.push(immutableJson(event));s.deployments=s.deployments.map(d=>d.id===deploymentId?immutableJson({...d,releaseId,status:'ROLLED_BACK_RECHECK_FIELD'}):d);});return copy(event);
}
export function validateReleaseWorkspace(data){
 const s=data.releaseWorkspace;if(s===undefined)return;boundedJson(s,'發布與現場紀錄',24*1024*1024);if(s.schema!=='agentcv-release-workspace-1'||['candidates','releases','deployments','observations','events'].some(k=>!Array.isArray(s[k])))throw Error('發布工作區格式無效');
 for(const r of [...s.candidates,...s.releases]){if(!r.id||r.fingerprint!==releaseFingerprint(r.payload)||r.payload.schema!=='agentcv-release-definition-1')throw Error('發布內容身份不一致');validateUnderstandingContent(r.payload.understanding.content);if(r.status==='PUBLISHED'&&r.actor!=='human')throw Error('發布缺少人類採用');}
 const releases=new Set(s.releases.map(r=>r.id)),deployments=new Set(s.deployments.map(d=>d.id));for(const d of s.deployments)if(d.actor!=='human'||!releases.has(d.releaseId))throw Error('部署沒有已發布版本');for(const o of s.observations)if(o.actor!=='human'||!deployments.has(o.deploymentId)||!releases.has(o.releaseId)||!o.recordRef?.sha256||!Number.isFinite(o.totalMs))throw Error('現場觀測來源不完整');
 for(const key of ['candidates','releases','deployments','observations','events'])s[key]=s[key].map(immutableJson);
}
export function currentReleaseState(p){const scheme=p.purposeScheme||(p.data||p).purposeScheme,basis=schemeFingerprint(scheme),r=releaseWorkspace(p).releases.findLast(r=>schemeFingerprint(r.payload.scheme)===basis);return r?auditSchemeUnderstanding(p,scheme).ok?{status:'PUBLISHED',id:r.id,label:'軟體已發布，現場另行核對'}:{status:'STALE',id:r.id,label:'檢測含義已改變，發布需重新核對'}:{status:'NOT_RELEASED',label:'未發布'};}
export function releasedDelivery(p,delivery){return currentReleaseState(p).status==='PUBLISHED'?{...delivery,state:'SOFTWARE_RELEASED',label:'軟體方案已發布，現場另行核對',delivered:true,reason:'已保存人類核對的軟體發布版本；不代表設備或產線驗收。'}:delivery;}
export async function releasePackageProject(p,releaseId){
 const release=releaseWorkspace(p).releases.find(r=>r.id===releaseId);if(!release)throw Error('已發布版本不存在');sameReleasedInputs(p,release);const epoch=p.epoch,data=p.data;
 const acceptance=release.payload.acceptance,ids=new Set([...acceptance.baseline.samples.flatMap(s=>s.imageIds),...release.payload.referenceIdentities.map(r=>r.imageId),...release.payload.observations.flatMap(o=>o.evidence.images?.map(i=>i.imageId)||[])]),images=[];
 for(const id of ids){const image=p.imageRecord(id);if(!image)throw Error('發布包需要的原圖不存在');const dataURL=await p.readImageAsset(id);if(p.epoch!==epoch||p.data!==data)throw Error('專案已改變，停止準備發布包');images.push({...copy(image),dataURL});}
 const execution=p.data.datasetExecutions.find(e=>e.id===acceptance.executionId);if(!execution)throw Error('發布驗收紀錄不在目前專案');
 const understanding=copy(understandingState(p)),revision=release.payload.understanding.revision;understanding.history=understanding.history.slice(0,revision);understanding.current=copy(release.payload.understanding);understanding.revision=revision;understanding.pending=null;understanding.observations=copy(release.payload.observations);
 const saved=plain({schema:p.data.schema,name:release.payload.name,images,activeId:images[0]?.id||null,config:copy(p.data.config),events:[],chat:[],workflow:copy(p.data.workflow),purposeScheme:copy(release.payload.scheme),understanding,resourceAssets:copy((p.data.resourceAssets||[]).filter(a=>Object.values(release.payload.resourceIdentities).some(r=>r.sha256===a.sha256))),acceptanceWorkspace:{schema:'agentcv-project-acceptance-1',draft:copy(release.payload.agreement.criteria),agreements:[copy(release.payload.agreement)],assignments:Object.fromEntries(acceptance.baseline.samples.flatMap(s=>s.imageIds.map(id=>[id,{partition:'acceptance',group:s.group,condition:s.condition,conditionIds:s.conditionIds||[]}]))),baselines:[copy(acceptance.baseline)],cases:[]},datasetExecutions:[copy(execution)],algorithmRuns:copy((p.data.algorithmRuns||[]).filter(r=>release.payload.observations.some(o=>o.evidence.runId===r.runId))),releaseWorkspace:{...blank(),releases:[copy(release)]},releasePackage:{schema:'agentcv-release-package-1',releaseId:release.id,fingerprint:release.fingerprint,environment:copy(release.payload.environment)}});
 return saved;
}
