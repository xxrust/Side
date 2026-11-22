import {compileDataContracts} from './data-contract.js';
import validateStructure from './workpiece-schema.generated.js';
import {decisionEvidenceIssues} from './decision-evidence.js';
import {timingRequirementIssues} from './inspection-timing.js';
import {lifecycleOrder} from './workpiece-lifecycle.js';
import {compileClassificationSpec} from './classification-spec.js';
import {validateOperationEvidenceJustification} from './pipeline-evidence-contract.js';
export const isWorkpiecePlan=scheme=>scheme?.execution?.unit==='workpiece';
export function compileWorkpiecePlan(scheme){
 // Native nodes intentionally omit Python source. Validate the rest of the
 // canonical shape without manufacturing executable code in the saved plan.
 const structureValid=validateStructure(scheme),rawIssues=structureValid?[]:validateStructure.errors;
 const structureIssues=rawIssues.map(e=>{
  const keys=e.instancePath.split('/').slice(1).map(k=>k.replace(/~1/g,'/').replace(/~0/g,'~'));if(e.params.missingProperty)keys.push(e.params.missingProperty);const path=keys.join('.')||'scheme';
  const code=path==='operatorGraph.edges'?'EDGES_INVALID':/^operatorGraph\.edges\.\d+$/.test(path)?'EDGE_INVALID':/^operatorGraph\.nodes\.\d+\.inputs(?:\.|$)/.test(path)?'NODE_INPUT_INVALID':/^operatorGraph\.nodes\.\d+\.prerequisites/.test(path)?'ALTERNATIVE_INPUT_INVALID':'PLAN_SCHEMA_INVALID';
  return {code,path,jsonPointer:e.instancePath,keyword:e.keyword,message:`${path}: ${e.message}`,hint:'依 get_purpose_scheme_capabilities 的 canonicalSchema 修正字段型别或必填内容，再验证。'};
 });
 const structureQuestions=structureIssues.map(e=>({id:`${e.code}:${e.path}:${e.keyword}`,code:e.code,path:e.path,question:e.message}));
 // Wrong containers cannot safely reach semantic traversal. Missing fields and
 // scalar constraints still allow useful domain diagnostics in the same reply.
 if(rawIssues.some(e=>e.keyword==='type'&&['object','array'].includes(e.params.type)))return {ok:false,mode:'scheme',isDraft:false,errors:structureIssues,questions:structureQuestions,warnings:[],order:[],schema:'agentcv-workpiece-plan-1'};
 const {errors,questions}=compileClassificationSpec(scheme.classificationSpec),warnings=[],nodes=scheme.operatorGraph?.nodes,rawEdges=scheme.operatorGraph?.edges,edges=Array.isArray(rawEdges)?rawEdges:[];
 errors.push(...structureIssues);questions.push(...structureQuestions);
 const add=(code,path,message)=>{errors.push({code,path,message,hint:'修正目前方案宣告，再重新编译。'});questions.push({id:`${code}:${path}`,code,path,question:message});};
 for(const issue of timingRequirementIssues(scheme.execution?.timingRequirement))add(issue.code,issue.path,issue.message);
 if(!scheme.id)add('SCHEME_ID_REQUIRED','id','方案需要稳定ID。');
 if(!Array.isArray(scheme.execution?.inputSlots)||!scheme.execution.inputSlots.length||scheme.execution.inputSlots.some(s=>!s.id||typeof s.required!=='boolean'))add('UNIT_INPUT_SLOTS_REQUIRED','execution.inputSlots','声明同一工件的具名视图；通常一个必需image slot。');
 if(scheme.execution.referenceInputs!==undefined&&(!scheme.execution.referenceInputs||typeof scheme.execution.referenceInputs!=='object'||Array.isArray(scheme.execution.referenceInputs)||Object.entries(scheme.execution.referenceInputs).some(([slot,id])=>!slot.trim()||typeof id!=='string'||!id.trim())))add('REFERENCE_INPUTS_INVALID','execution.referenceInputs','固定参考需slot→真实image ID对象，不是待检工件或同件多视图。');
 if(!Array.isArray(nodes)||!nodes.length||nodes.some(n=>!n||typeof n!=='object'))return {ok:false,errors:[...errors,{code:'GRAPH_EMPTY',path:'operatorGraph.nodes',message:'完整方案图不可空白。'}],questions};
 if(edges.some(e=>!e||typeof e!=='object'))return {ok:false,errors:[...errors,{code:'EDGE_INVALID',path:'operatorGraph.edges',message:'资料边需要有效对象。'}],questions};
 const ids=new Set(nodes.map(n=>n.id)),byId=new Map(nodes.map(n=>[n.id,n]));
 if(ids.size!==nodes.length||ids.has(undefined))add('NODE_ID_INVALID','operatorGraph.nodes','节点ID不可重复或空白。');
 if(rawEdges!==undefined&&!Array.isArray(rawEdges))add('EDGES_INVALID','operatorGraph.edges','依赖边必须为数组。');
 for(const [i,e]of (Array.isArray(edges)?edges:[]).entries())if(!e||!ids.has(e.from)||!ids.has(e.to)||e.from===e.to)add('EDGE_INVALID',`operatorGraph.edges.${i}`,'边必须连接两个真实且不同节点。');
 for(const [i,n]of nodes.entries()){
  const p=`operatorGraph.nodes.${i}`;
  const native=!!n.nativePlan;
  if(!native&& (typeof n.code!=='string'||!n.code.trim()))add('NODE_CODE_REQUIRED',p+'.code','Python fallback 节点需要完整可执行程序；Rust 节点请提供 nativePlan。');
  if(native&&(!n.nativePlan||n.nativePlan.backend!=='rust-native'||!n.nativePlan.plan||!Array.isArray(n.nativePlan.plan.nodes)||!n.nativePlan.plan.nodes.length))add('NATIVE_PLAN_INVALID',p+'.nativePlan','Rust 节点需要 nativePlan.backend="rust-native" 与非空 typed plan。');
  if(!Array.isArray(n.expected_outputs)||!n.expected_outputs.length)add('NODE_OUTPUTS_REQUIRED',p+'.expected_outputs','声明实际图像／数据产物。');
  if(Array.isArray(n.expected_outputs)&&new Set(n.expected_outputs.map(o=>o.id)).size!==n.expected_outputs.length)add('NODE_OUTPUT_ID_DUPLICATE',p+'.expected_outputs','产物 ID 不可重复，避免输入指向不明确。');
  const gates=(Array.isArray(n.justification?.boundaries)?n.justification.boundaries:[]).filter(b=>b.check?.kind==='gate').map(b=>b.check.id);
  const audit=validateOperationEvidenceJustification(n.justification,{nodeId:n.id,requiredParameters:Object.keys(n.parameters||{}).map(name=>({name,source:'agent-proposal'})),evidenceArtifacts:Array.isArray(n.expected_outputs)?n.expected_outputs:[],gateIds:gates,allowVisuals:true});errors.push(...audit.errors);
  let ancestor=n,seen=new Set(),level=1;while(ancestor.parentId){if(seen.has(ancestor.id)||!byId.has(ancestor.parentId)){add('NODE_PARENT_INVALID',p+'.parentId','父节点不存在或形成循环。');break;}seen.add(ancestor.id);ancestor=byId.get(ancestor.parentId);level++;}if(level>3)add('NODE_DEPTH_EXCEEDED',p+'.parentId','工程节点最多三层；图容器与内部算子不计。');
  if(n.inputs&&(!n.inputs||typeof n.inputs!=='object'||Array.isArray(n.inputs)))add('NODE_INPUT_INVALID',p+'.inputs','具名输入需要slot→nodeId/artifactId对象。');
  if(n.prerequisites?.anyOf!==undefined&&!Array.isArray(n.prerequisites.anyOf))add('ALTERNATIVE_INPUT_INVALID',p+'.prerequisites.anyOf','替代前提需要node ID数组。');
  for(const output of Array.isArray(n.expected_outputs)?n.expected_outputs:[])if(output.role!==undefined&&!['result','intermediate'].includes(output.role))add('NODE_OUTPUT_ROLE_INVALID',p+'.expected_outputs','产物role仅支持result或intermediate；须明确节点输出，不从图名猜测。');
  for(const [slot,input]of Object.entries(n.inputs&&typeof n.inputs==='object'&&!Array.isArray(n.inputs)?n.inputs:{})){if(!input||typeof input!=='object'){add('NODE_INPUT_INVALID',p+'.inputs.'+slot,'具名输入需要nodeId/artifactId对象。');continue;}const parent=byId.get(input.nodeId);if(!parent?.expected_outputs?.some(a=>a.id===input.artifactId)||!edges.some(e=>e.from===input.nodeId&&e.to===n.id))add('NODE_INPUT_INVALID',p+'.inputs.'+slot,'具名输入须引用真实上游宣告产物并有资料边。');}
  for(const id of Array.isArray(n.prerequisites?.anyOf)?n.prerequisites.anyOf:[])if(!ids.has(id)||!edges.some(e=>e.from===id&&e.to===n.id))add('ALTERNATIVE_INPUT_INVALID',p+'.prerequisites','替代前提必须是明确上游资料边。');
  if(n.when&&(!ids.has(n.when.nodeId)||!['VALID','NOT_FOUND','FAULT','COMPLETED'].includes(n.when.status)||!edges.some(e=>e.from===n.when.nodeId&&e.to===n.id)))add('BRANCH_CONDITION_INVALID',p+'.when','分支条件须引用上游的VALID／NOT_FOUND／FAULT／COMPLETED状态。');
 }
 const producers=new Map();
 for(const [i,n] of nodes.entries())for(const output of Array.isArray(n.expected_outputs)?n.expected_outputs:[]){const prior=producers.get(output.id);if(prior&&prior!==n.id)warnings.push({code:'DUPLICATE_ARTIFACT_PRODUCER',path:`operatorGraph.nodes.${i}.expected_outputs`,message:`产物 ${output.id} 由 ${prior} 与 ${n.id} 重复命名；输入仍以 nodeId+artifactId 绑定，请改成节点内唯一名称。`,hint:'这是相容警告，不会把有明确 nodeId 的合法输入判成无效。',level:'warning'});else producers.set(output.id,n.id);}
 const edgeKeys=new Set();
 for(const [i,e] of edges.entries()){const key=`${e?.from}->${e?.to}`;if(edgeKeys.has(key))add('DUPLICATE_DEPENDENCY_EDGE',`operatorGraph.edges.${i}`,'同一依赖边不可重复宣告；重复边会造成追踪与编排歧义。');edgeKeys.add(key);}
 const contracts=compileDataContracts(scheme);errors.push(...contracts.errors);questions.push(...contracts.errors.map(e=>({id:`${e.code}:${e.path}`,code:e.code,path:e.path,question:e.message})));
 const visited=new Set(),order=[];while(order.length<nodes.length&&!errors.some(e=>e.code==='EDGE_INVALID')){const node=nodes.find(n=>!visited.has(n.id)&&edges.filter(e=>e.to===n.id).every(e=>visited.has(e.from)));if(!node){add('GRAPH_CYCLE','operatorGraph','完整方案含循环，无法编排执行。');break;}visited.add(node.id);order.push(node.id);}
 const metrics=new Set((Array.isArray(scheme.classificationSpec?.metrics)?scheme.classificationSpec.metrics:[]).filter(m=>m&&typeof m==='object').map(m=>m.id));
 for(const metric of metrics)if(!(Array.isArray(scheme.metricBindings)?scheme.metricBindings:[]).some(b=>b&&b.metric===metric&&ids.has(b.nodeId)&&typeof b.path==='string'))add('METRIC_BINDING_REQUIRED','metricBindings.'+metric,'分类量须明确引用某节点result路径。');
 for(const issue of decisionEvidenceIssues(scheme))add(issue.code,issue.path,issue.message);
 const lifecycle=errors.length?{ok:false,order,dependencies:[]}:lifecycleOrder(nodes,edges);if(!errors.length&&!lifecycle.ok)add('GROUP_LIFECYCLE_CYCLE','operatorGraph','父目的外部用户须等待其子节点；这些生命周期前提形成循环，请调整节点边界或依赖。');
 return {ok:errors.length===0,mode:'scheme',isDraft:false,schema:'agentcv-workpiece-plan-1',errors,questions,warnings:[...contracts.warnings,...warnings],order:lifecycle.ok?lifecycle.order:order,lifecycleDependencies:lifecycle.dependencies,version:'agentcv-purpose-compiler-2'};
}
