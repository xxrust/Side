import {compareBaselineExecutions} from './project-acceptance.js';
import {understandingState,understandingEntries} from './project-understanding.js';
import {schemeFingerprint} from './purpose-compiler.js';
import {immutableJson} from './json-snapshot.js';
import {copy,changeToken,object,text,strings,boundedJson,stable} from './understanding-utils.js';

export const EXPERIENCE_SCHEMA='agentcv-engineering-experience-1';
const blank=()=>({schema:'agentcv-project-experience-1',records:[],imports:[]});
export const experienceState=p=>(p.data||p).engineeringExperience||blank();
export function validateExperience(entry){
 boundedJson(entry,'工程经验',2*1024*1024);if(!object(entry)||entry.schema!==EXPERIENCE_SCHEMA)throw Error('工程经验格式无效');
 for(const key of ['id','name','method','lesson','limits'])text(entry[key],key,key==='id'?200:16000);
 if(!object(entry.source)||!entry.source.baselineId||!entry.source.beforeExecutionId||!entry.source.afterExecutionId||!Array.isArray(entry.source.samples)||!entry.source.samples.length||entry.evidenceScope!=='historical-only')throw Error('工程经验缺少固定样本与实算来源');
 if(!['keep-current','keep-previous','needs-more-data'].includes(entry.proposal))throw Error('工程经验需保留建议与未知');
 if(!Array.isArray(entry.conditions)||!Array.isArray(entry.objects)||!entry.comparison?.before||!entry.comparison?.after||!entry.programs?.before||!entry.programs?.after||schemeFingerprint(entry.programs.before)!==entry.source.beforeSchemeFingerprint||schemeFingerprint(entry.programs.after)!==entry.source.afterSchemeFingerprint||entry.comparison.before.executionId!==entry.source.beforeExecutionId||entry.comparison.after.executionId!==entry.source.afterExecutionId)throw Error('经验的方案、比较与实算身份不一致');
 if(entry.review&&(entry.review.actor!=='human'||!['adopted','rejected'].includes(entry.review.decision)||!entry.review.reason))throw Error('经验采用缺少人类核对');return entry;
}
export function recordEngineeringExperience(p,input){
 const comparison=compareBaselineExecutions(p,input.beforeId,input.afterId),before=p.data.datasetExecutions.find(e=>e.id===input.beforeId),after=p.data.datasetExecutions.find(e=>e.id===input.afterId),baseline=p.data.acceptanceWorkspace.baselines.find(b=>b.id===after.baselineId);
 if(before.status==='RUNNING'||after.status==='RUNNING'||!before.schemeSnapshot||!after.schemeSnapshot)throw Error('请先保存两次完整方案与实算记录；执行中或缺少历史方案时不能整理成已验证经验');
 for(const key of ['name','method','lesson','limits'])text(input[key],key,16000);
 const counterexamples=strings(input.counterexampleUnitIds||[],'反例工件');for(const id of counterexamples)if(!baseline.samples.some(s=>s.id===id))throw Error('反例必须是本次固定基准内的真实工件');
 const content=understandingState(p).current?.content,record={schema:EXPERIENCE_SCHEMA,id:crypto.randomUUID(),name:input.name,method:input.method,lesson:input.lesson,limits:input.limits,proposal:input.proposal,counterexampleUnitIds:counterexamples,at:new Date().toISOString(),actor:'agent',review:null,evidenceScope:'historical-only',
  source:{projectName:p.data.name||p.data.title||'未命名项目',baselineId:baseline.id,beforeExecutionId:before.id,afterExecutionId:after.id,beforeSchemeFingerprint:before.schemeFingerprint,afterSchemeFingerprint:after.schemeFingerprint,samples:copy(baseline.samples.map(s=>({unitId:s.id,identities:s.identities,conditionIds:s.conditionIds||[],expected:s.expected||null}))),referenceIdentities:copy(baseline.referenceIdentities),agreement:copy(p.data.acceptanceWorkspace.agreements.find(a=>a.id===after.acceptanceAgreementId)||null)},
  conditions:copy(baseline.conditions?.items||[]),objects:copy((content?.objects||[]).map(o=>({name:o.name,description:o.description}))),meaningSnapshot:copy(after.understandingSnapshot||null),
  comparison:copy(comparison),programs:{before:copy(before.schemeSnapshot),after:copy(after.schemeSnapshot)}};
 // Optional unknown fields in the existing regression report use undefined.
 // Persist the same JSON shape as project save, without filling missing facts.
 const saved=JSON.parse(JSON.stringify(record));validateExperience(saved);p.mutate('engineering_experience_recorded',()=>{p.data.engineeringExperience??=blank();p.data.engineeringExperience.records.push(immutableJson(saved));});return copy(saved);
}
export function reviewEngineeringExperience(p,id,{decision,reason}={}){
 const entry=experienceState(p).records.find(e=>e.id===id);if(!entry)throw Error('工程经验不存在');if(!['adopted','rejected'].includes(decision))throw Error('请选择保留或退回');text(reason,'核对理由');
 const review={actor:'human',decision,reason,at:new Date().toISOString()};p.mutate('engineering_experience_reviewed',()=>{p.data.engineeringExperience.records=p.data.engineeringExperience.records.map(e=>e.id===id?immutableJson({...e,review}):e);});return copy(review);
}
export function experienceApplicability(p,entry){
 validateExperience(entry);const current=understandingState(p).current?.content,names=new Set((current?.objects||[]).map(o=>o.name)),conditions=current?.conditions||[];
 return {matchedObjectNames:entry.objects.filter(o=>names.has(o.name)).map(o=>o.name),conditions:entry.conditions.map(c=>({name:c.name,status:conditions.some(n=>n.description===c.description)?'SAME_DESCRIPTION':conditions.some(n=>n.name===c.name)?'SAME_NAME_DIFFERENT_DESCRIPTION':'NEEDS_CHECK',description:c.description})),currentSchemeMatchesSource:schemeFingerprint(p.purposeScheme)===entry.source.afterSchemeFingerprint,scope:'名称或说明相同只能协助检索；是否适用仍须核对物体、条件及反例，并在目前项目重新实算。'};
}
export function importEngineeringExperience(p,entry,{libraryId,sha256}={}){
 validateExperience(entry);if(entry.review?.decision!=='adopted')throw Error('此历史经验尚未经原项目人类核对');
 const imported={id:crypto.randomUUID(),libraryId:libraryId||null,sha256:sha256||null,entry:copy(entry),applicability:experienceApplicability(p,entry),at:new Date().toISOString(),status:'REFERENCE_ONLY'};
 p.mutate('engineering_experience_referenced',()=>{p.data.engineeringExperience??=blank();p.data.engineeringExperience.imports.push(immutableJson(imported));});return copy(imported);
}
export function experienceContext(p,{offset=0,limit=20}={}){
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('经验分页需要有效 offset 和 limit');const s=experienceState(p);
 return {schema:s.schema,total:s.records.length,offset,records:copy(s.records.slice(offset,offset+limit)),imports:copy(s.imports.slice(offset,offset+limit)),scope:'经验保留原项目、固定样本、前后方案及失败；导入只提供参考，不改目前分类规则或人工答案。'};
}
export function validateProjectExperience(data){
 const s=data.engineeringExperience;if(s===undefined)return;if(s.schema!=='agentcv-project-experience-1'||!Array.isArray(s.records)||!Array.isArray(s.imports))throw Error('项目经验格式无效');
 const ids=new Set();for(const e of s.records){validateExperience(e);if(ids.has(e.id))throw Error('经验识别重复');ids.add(e.id);}for(const i of s.imports){validateExperience(i.entry);if(i.status!=='REFERENCE_ONLY')throw Error('历史经验不可当成目前的验收证据');}
 s.records=s.records.map(immutableJson);s.imports=s.imports.map(immutableJson);
}
export const engineeringExperienceMethods={experienceContext(options){return experienceContext(this,options);},recordEngineeringExperience(input){return recordEngineeringExperience(this,input);},reviewEngineeringExperience(id,input){return reviewEngineeringExperience(this,id,input);}};
