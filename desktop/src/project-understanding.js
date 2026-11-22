import {immutableJson} from './json-snapshot.js';
import {copy,stable,changeToken,object,text,strings,boundedJson} from './understanding-utils.js';

export const UNDERSTANDING_SCHEMA='agentcv-project-understanding-1';
export const understandingKinds=Object.freeze({objects:'对象',relations:'关系',quantities:'要量什么',defects:'什么情况算缺陷',conditions:'适用条件',questions:'还没弄清楚的事'});
export const optionalUnderstandingKinds=Object.freeze({nuisanceFactors:'干扰因子（非缺陷波动）'});
export const allUnderstandingKinds=Object.freeze({...understandingKinds,...optionalUnderstandingKinds});
export const EPISTEMIC_STATES=Object.freeze(['known','assumed','unresolved','refuted']);
export const DEFINITION_SCOPES=Object.freeze(['core_ontology','domain_pack','project']);
export const ONTOLOGY_TYPES=Object.freeze(['PhysicalObject','Feature','ObservableProxy','QualityCharacteristic','DefectType','Condition','NuisanceFactor']);
export const OBSERVABILITY_STATUSES=Object.freeze(['visible','estimated','ambiguous','not_observed']);
export const blankUnderstanding=()=>({schema:UNDERSTANDING_SCHEMA,revision:0,current:null,pending:null,history:[],observations:[],reviews:[]});
export const understandingState=p=>(p.data||p).understanding||blankUnderstanding();
export const understandingEntries=content=>Object.entries(allUnderstandingKinds).flatMap(([kind])=>(content?.[kind]||[]).map(entry=>({...entry,kind})));
export function validateUnderstandingContent(value){
 boundedJson(value,'共同理解');if(!object(value))throw Error('共同理解需要完整内容');
 const allowed=['goal','sources',...Object.keys(allUnderstandingKinds)];if(Object.keys(value).some(k=>!allowed.includes(k)))throw Error('共同理解含未知字段');
 text(value.goal,'要完成的事情',16000);
 if(!Array.isArray(value.sources)||!value.sources.length||value.sources.length>256)throw Error('请保留人类说明、文件或 Agent 提议的来源');
 const sourceIds=new Set();for(const s of value.sources){if(!object(s)||!['human','document','agent','sim_spec'].includes(s.kind)||sourceIds.has(s.id))throw Error('共同理解来源格式错误');text(s.id,'来源识别',200);text(s.ref,'来源位置',2000);text(s.text,'来源原文',20000);sourceIds.add(s.id);}
 const ids=new Map();for(const [kind]of Object.entries(allUnderstandingKinds)){
  const optional=Object.hasOwn(optionalUnderstandingKinds,kind);
  if(optional&&value[kind]===undefined)continue;
  if(!Array.isArray(value[kind])||value[kind].length>256)throw Error(allUnderstandingKinds[kind]+'需要有界清单');
  for(const entry of value[kind]){
   if(!object(entry)||ids.has(entry.id))throw Error('共同理解的识别重复或不完整');
   text(entry.id,'内容识别',200);text(entry.name,'名称',200);text(entry.description,'用常用语言说明的含义',8000);
   if(!EPISTEMIC_STATES.includes(entry.state))throw Error('请区分已知、假设、未解决与已否定');
   if(entry.definitionScope!==undefined&&!DEFINITION_SCOPES.includes(entry.definitionScope))throw Error('定义作用域仅限 core_ontology、domain_pack 或 project，不得混入工件或运行实例');
   if(entry.ontologyType!==undefined&&!ONTOLOGY_TYPES.includes(entry.ontologyType))throw Error('本体类型无效：'+entry.ontologyType);
   if(entry.observability!==undefined){
    if(!object(entry.observability)||!OBSERVABILITY_STATUSES.includes(entry.observability.status))throw Error('可观测性状态必须是 visible、estimated、ambiguous 或 not_observed');
    if(entry.observability.visualProxy!==undefined)text(entry.observability.visualProxy,'视觉代理量说明',1000);
   }
   for(const ref of strings(entry.sourceIds,'来源识别',64))if(!sourceIds.has(ref))throw Error('共同理解引用不存在的来源');
   if(!entry.sourceIds.length)throw Error('每项共同理解都需要来源');ids.set(entry.id,kind);
  }
 }
 const refs=(entry,key,kinds,required=false)=>{const values=entry[key]??[];strings(values,key);if(required&&!values.length)throw Error(entry.name+'缺少所指对象');for(const id of values)if(!ids.has(id)||kinds&&!kinds.includes(ids.get(id)))throw Error(entry.name+'引用的'+key+'不存在或类型不符');};
 for(const e of value.objects)if(e.parentId!==undefined){if(ids.get(e.parentId)!=='objects'||e.parentId===e.id)throw Error('部件需要另一个真实对象作为所属对象');const seen=new Set([e.id]);let p=e.parentId;while(p){if(seen.has(p))throw Error('部件所属关系不能绕回自身');seen.add(p);p=value.objects.find(o=>o.id===p)?.parentId;}}
 for(const e of value.relations){if(ids.get(e.subjectId)!=='objects'||ids.get(e.objectId)!=='objects'||e.subjectId===e.objectId)throw Error(e.name+'需要两个不同的对象');text(e.predicate,'关系含义',200);if(e.qualifiers!==undefined&&!object(e.qualifiers))throw Error(e.name+'的 qualifiers 必须是对象');}
 for(const e of value.quantities){refs(e,'subjectIds',['objects'],true);refs(e,'referenceIds',['objects']);if(e.relationId!==undefined&&ids.get(e.relationId)!=='relations')throw Error('量测引用的关系不存在');text(e.unit,'单位',100);}
 for(const e of value.defects){refs(e,'subjectIds',['objects'],true);refs(e,'relationIds',['relations']);refs(e,'quantityIds',['quantities']);}
 for(const e of value.conditions){refs(e,'aboutIds');if(typeof e.requiredForAcceptance!=='boolean')throw Error('适用条件需要说明是否纳入验收');}
 for(const e of value.questions)refs(e,'aboutIds');
 for(const e of value.nuisanceFactors||[])refs(e,'aboutIds');
 return value;
}
function meaning(entry){const {name,sourceIds,...rest}=entry;return rest;}
export function referencedUnderstanding(content,aboutIds){
 if(!content)return [];
 const entries=understandingEntries(content),byId=new Map(entries.map(e=>[e.id,e])),selected=new Set(aboutIds||entries.map(e=>e.id));
 // Meaning follows referenced objects/relations, including their definitions.
 const expand=id=>{const e=byId.get(id);if(!e)throw Error('共同理解引用不存在的内容：'+id);for(const ref of [e.parentId,e.subjectId,e.objectId,e.relationId,...(e.subjectIds||[]),...(e.referenceIds||[]),...(e.relationIds||[]),...(e.quantityIds||[]),...(e.aboutIds||[])].filter(Boolean))if(!selected.has(ref)){selected.add(ref);expand(ref);}};
 for(const id of [...selected])expand(id);
 return [...selected].sort().map(id=>byId.get(id));
}
export function understandingFingerprint(content,aboutIds){return content?changeToken({goal:content.goal,entries:referencedUnderstanding(content,aboutIds).map(meaning)}):null;}
export function understandingDiff(before,after){
 const a=new Map(understandingEntries(before).map(e=>[e.id,e])),b=new Map(understandingEntries(after).map(e=>[e.id,e]));
 return {goalChanged:(before?.goal||'')!==(after?.goal||''),added:[...b.keys()].filter(id=>!a.has(id)),removed:[...a.keys()].filter(id=>!b.has(id)),changed:[...b.keys()].filter(id=>a.has(id)&&stable(meaning(a.get(id)))!==stable(meaning(b.get(id)))),renamed:[...b.keys()].filter(id=>a.has(id)&&a.get(id).name!==b.get(id).name)};
}
export function understandingImpact(p,content){
 const before=understandingState(p).current?.content,diff=understandingDiff(before,content),changed=new Set([...diff.changed,...diff.removed]),scheme=p.purposeScheme||(p.data||p).purposeScheme,nodes=scheme?.operatorGraph?.nodes||[];
 const dependents=[...understandingEntries(before),...understandingEntries(content)];let expanded=true;
 while(expanded){expanded=false;for(const e of dependents)if(!changed.has(e.id)&&[e.parentId,e.subjectId,e.objectId,e.relationId,...(e.subjectIds||[]),...(e.referenceIds||[]),...(e.relationIds||[]),...(e.quantityIds||[]),...(e.aboutIds||[])].some(id=>changed.has(id))){changed.add(e.id);expanded=true;}}
 const directly=nodes.filter(n=>diff.goalChanged||(n.aboutIds||[]).some(id=>changed.has(id))||(n.expected_outputs||[]).some(o=>(o.meaning?.aboutIds||[]).some(id=>changed.has(id))));
 const affected=new Set(directly.map(n=>n.id));let grew=true;while(grew){grew=false;for(const e of scheme?.operatorGraph?.edges||[])if(affected.has(e.from)&&!affected.has(e.to)){affected.add(e.to);grew=true;}}
 return {...diff,affectedMeaningIds:[...changed],affectedNodeIds:[...affected],classificationMayChange:diff.goalChanged||(scheme?.metricBindings||[]).some(b=>changed.has(b.quantityId)||affected.has(b.nodeId)),requiresRegression:diff.goalChanged||changed.size>0};
}
function edit(p,action,fn){return p.mutate(action,()=>{p.data.understanding??=blankUnderstanding();const s=p.data.understanding;s.changeRevision=(s.changeRevision||0)+1;return fn(s);});}
export function proposeUnderstanding(p,content,{expectedRevision,reason,actor='agent'}={}){
 validateUnderstandingContent(content);const s=understandingState(p);if(expectedRevision!==s.revision)throw Object.assign(Error('共同理解已改变，请读取最新内容再修改'),{code:'UNDERSTANDING_STALE'});
 text(reason,'修改理由');if(!['human','agent'].includes(actor))throw Error('提案作者无效');
 const proposal={id:crypto.randomUUID(),baseRevision:s.revision,content:copy(content),reason,actor,at:new Date().toISOString(),impact:understandingImpact(p,content)};
 edit(p,'understanding_proposed',state=>state.pending=proposal);return copy(proposal);
}
export function confirmUnderstanding(p,proposalId){
 const s=understandingState(p),proposal=s.pending;if(!proposal||proposal.id!==proposalId||proposal.baseRevision!==s.revision)throw Error('提案不存在或共同理解已改变，请重新核对');
 validateUnderstandingContent(proposal.content);
 const revision=immutableJson({id:crypto.randomUUID(),revision:s.revision+1,proposalId,content:copy(proposal.content),fingerprint:understandingFingerprint(proposal.content),actor:'human',at:new Date().toISOString(),reason:proposal.reason,impact:understandingImpact(p,proposal.content)});
 edit(p,'understanding_confirmed',state=>{state.revision=revision.revision;state.current=revision;state.history.push(revision);state.pending=null;});
 return copy(revision);
}
export function rejectUnderstanding(p,proposalId,reason){
 const s=understandingState(p);if(s.pending?.id!==proposalId)throw Error('待核对的共同理解已改变');text(reason,'暂不采用的理由');
 edit(p,'understanding_rejected',state=>{state.reviews.push({id:crypto.randomUUID(),proposalId,actor:'human',decision:'rejected',reason,at:new Date().toISOString()});state.pending=null;});
}
export function understandingMarkdown(content,{revision,status}={}){
 if(!content)return '目前还没有共同理解。先说明要检查什么，再一起指出图中的对象。';
 const stateName={known:'已知',assumed:'目前的假设',unresolved:'还没弄清楚',refuted:'已否定'},obsName={visible:'直接可见',estimated:'遮挡推估',ambiguous:'有歧义',not_observed:'目前不可见'},lines=['# 我们对这个检测的理解','',content.goal,''];
 if(revision!==undefined)lines.push(`版本：${revision}。${status||'等待核对'}。`,'');
 const byId=new Map(understandingEntries(content).map(e=>[e.id,e])),name=id=>byId.get(id)?.name||'尚未指明';
 for(const [key,label]of Object.entries(allUnderstandingKinds)){if(!content[key]?.length)continue;lines.push('## '+label,'');for(const e of content[key]){
  lines.push(`### ${e.name}`, '', e.description, '', `目前状态：${stateName[e.state]||e.state}。`);
  if(e.observability)lines.push(`视觉可见性：${obsName[e.observability.status]||e.observability.status}${e.observability.visualProxy?`（视觉代理量：${e.observability.visualProxy}）`:''}。`);
  if(key==='objects'&&e.parentId)lines.push(`它是「${name(e.parentId)}」的一个部件。`);
  if(key==='relations')lines.push(`这是在说「${name(e.subjectId)}」和「${name(e.objectId)}」之间的「${e.predicate}」。`);
  if(key==='quantities')lines.push(`要量的对象：${e.subjectIds.map(name).join('、')}。${e.referenceIds?.length?'以 '+e.referenceIds.map(name).join('、')+' 为基准。':''}单位：${e.unit}。`);
  if(key==='defects'){lines.push('涉及的对象：'+e.subjectIds.map(name).join('、')+'。');if(e.relationIds?.length)lines.push('相关关系：'+e.relationIds.map(name).join('、')+'。');if(e.quantityIds?.length)lines.push('相关量测：'+e.quantityIds.map(name).join('、')+'。');}
  if(['conditions','questions','nuisanceFactors'].includes(key)&&e.aboutIds?.length)lines.push('这是在说：'+e.aboutIds.map(name).join('、')+'。');
  if(key==='conditions')lines.push(e.requiredForAcceptance?'验收时需要有这种情况的样本。':'目前只记录此条件，尚未要求验收覆盖。');
  for(const id of e.sourceIds){const source=content.sources.find(s=>s.id===id);lines.push(`依据：${source.kind==='agent'?'Agent 的提议':source.kind==='human'?'人类的说明':source.kind==='sim_spec'?'仿真规范':'参考文件'}，${source.ref}。`);}
  lines.push('');
 }}
 lines.push('## 原始说明与资料','');for(const source of content.sources){lines.push(`### ${source.ref}`,'',source.kind==='agent'?'以下是 Agent 的提议，请核对其依据。':source.kind==='human'?'以下是保存的人类说明。':source.kind==='sim_spec'?'以下是 3D 光学仿真规范的说明。':'以下是参考文件的摘录。','',...source.text.split('\n').map(line=>'> '+line),'');}
 return lines.join('\n');
}
export function understandingContext(p){
 const s=understandingState(p),current=s.current,entries=understandingEntries(current?.content),unresolved=entries.filter(e=>e.state==='unresolved'||e.kind==='questions');
 return {schema:s.schema,revision:s.revision,current:copy(current),pending:copy(s.pending),document:understandingMarkdown(current?.content,{revision:s.revision,status:current?'人类已核对；假设与未解决事项仍按原状保留':'等待核对'}),unresolved:copy(unresolved),history:s.history.map(r=>({revision:r.revision,at:r.at,reason:r.reason,impact:r.impact})),scope:'这是目前约定的含义，不是算法准确率证明。Agent 的提议须由人类在共同理解面板核对；观察与实测另保留来源。'};
}
export function validateUnderstandingState(data){
 const s=data.understanding;if(s===undefined)return;boundedJson(s,'共同理解工作区',8*1024*1024);
 if(s.schema!==UNDERSTANDING_SCHEMA||!Number.isSafeInteger(s.revision)||s.revision<0||['history','observations','reviews'].some(k=>!Array.isArray(s[k]))||s.history.length!==s.revision)throw Error('共同理解版本或记录不完整');
 for(const [index,r]of s.history.entries()){validateUnderstandingContent(r.content);if(r.revision!==index+1||r.actor!=='human'||r.fingerprint!==understandingFingerprint(r.content))throw Error('共同理解历史版本不一致');}
 if(s.revision?stable(s.current)!==stable(s.history.at(-1)):s.current!==null)throw Error('目前共同理解与历史版本不一致');
 if(s.pending){validateUnderstandingContent(s.pending.content);if(s.pending.baseRevision!==s.revision||!['human','agent'].includes(s.pending.actor))throw Error('待核对的共同理解版本不一致');}
 const observationIds=new Set();for(const observation of s.observations){
  const revision=s.history.find(r=>r.revision===observation.understandingRevision);
  if(!revision||!['visible','estimated','ambiguous','not_observed','counterexample'].includes(observation.kind)||observation.actor!=='agent'||observationIds.has(observation.id)||observation.meaningFingerprint!==understandingFingerprint(revision.content,[observation.aboutId]))throw Error('对象观察的含义或版本不一致');
  text(observation.id,'观察识别',200);text(observation.explanation,'观察说明');text(observation.limitations,'观察限制');observationIds.add(observation.id);
  const evidence=observation.evidence;if(!object(evidence)||!['annotation','artifact'].includes(evidence.kind))throw Error('对象观察缺少来源');
  if(evidence.kind==='artifact'){if(!Array.isArray(evidence.images)||!evidence.images.length||evidence.images.some(i=>!i.imageId||!/^[a-f0-9]{64}$/i.test(i.sha256||''))||!evidence.runId||!evidence.artifactId||!evidence.schemeFingerprint||!evidence.artifactFingerprint)throw Error('实算观察的来源不完整');}
  else if(!evidence.boardId||!evidence.itemId||!evidence.annotationId||!evidence.annotation||evidence.annotation.id!==evidence.annotationId||evidence.annotation.revision!==evidence.annotationRevision||!evidence.assetFingerprint)throw Error('标记观察的来源不完整');
  if(observation.review&&(!s.reviews.some(r=>stable(r)===stable(observation.review))||observation.review.actor!=='human'||!['accepted','rejected'].includes(observation.review.decision)))throw Error('观察核对缺少人类回执');
 }
}
export function prepareUnderstandingState(data){
 validateUnderstandingState(data);const s=data.understanding;if(!s)return;
 s.history=s.history.map(immutableJson);s.current=s.history.at(-1)||null;s.observations=s.observations.map(immutableJson);s.reviews=s.reviews.map(immutableJson);
}
export const projectUnderstandingMethods={
 understandingContext(){return understandingContext(this);},
 proposeUnderstanding(content,options){return proposeUnderstanding(this,content,options);},
 confirmUnderstanding(id){return confirmUnderstanding(this,id);},
 rejectUnderstanding(id,reason){return rejectUnderstanding(this,id,reason);}
};
