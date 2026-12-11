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
 if(scheme.execution.multiplicity!==undefined){
  const m=scheme.execution.multiplicity;
  if(!m||typeof m!=='object'||Array.isArray(m)||!['single','tray-grid','dynamic-multi'].includes(m.mode))add('MULTIPLICITY_INVALID','execution.multiplicity.mode','单帧多工件声明需使用 single / tray-grid / dynamic-multi。');
  else{
   if(m.mode==='tray-grid'&&(!Number.isInteger(m.rows)||m.rows<1||!Number.isInteger(m.cols)||m.cols<1))add('MULTIPLICITY_GRID_REQUIRED','execution.multiplicity','tray-grid 模式必须声明正整数 rows 与 cols（例如 4×5 料盘），禁止写死 left/middle/right。');
   if(m.mode==='tray-grid'&&m.allowEmptySlots===false)warnings.push({code:'TRAY_EMPTY_SLOT_STRICT',path:'execution.multiplicity.allowEmptySlots',message:'tray-grid 关闭了 allowEmptySlots：真实产线常有缺料/尾盘空槽，建议默认允许空槽归 EMPTY 而非整盘阻断或判 NG。',hint:'仅在工艺明确禁止任何空穴时才关闭 allowEmptySlots。',level:'warning'});
   if(m.mode==='dynamic-multi'&&(m.rows!==undefined||m.cols!==undefined))add('MULTIPLICITY_DYNAMIC_NO_GRID','execution.multiplicity','散料 dynamic-multi 模式禁止伪造固定行列 rows/cols；固定治具请改用 tray-grid。');
   if(m.mode!=='single'&&m.isolateInstanceFailures===false)add('MULTIPLICITY_FAILURE_ISOLATION_REQUIRED','execution.multiplicity.isolateInstanceFailures','单帧多工件必须开启实例级故障隔离（isolateInstanceFailures !== false），单件失败不得连坐同帧其余正常工件。');
  }
 }
 const multiplicityMode=scheme.execution?.multiplicity?.mode||'single';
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
  if(n.forEach!==undefined){
   const fe=n.forEach;
   if(!n.inputs||!Object.hasOwn(n.inputs,fe.fromSlot))add('FOREACH_INPUT_SLOT_MISSING',p+'.forEach.fromSlot',`forEach.fromSlot="${fe.fromSlot}" 必须在节点 inputs 中宣告并连边。`);
   if(n.executionScope==='frame')add('FOREACH_SCOPE_CONFLICT',p+'.executionScope','宣告 forEach 的节点不可同时标为 executionScope="frame"，应使用 "per-instance"。');
   if(multiplicityMode!=='single'&&fe.isolateFailures===false)add('FOREACH_ISOLATION_REQUIRED',p+'.forEach.isolateFailures','多工件 forEach 循环必须开启单实例故障隔离（isolateFailures !== false），单件崩溃不得连坐其余实例。');
  }
  const textBlob=`${n.title||''}\n${n.documentation||''}`;
  const codeBlob=typeof n.code==='string'?n.code:'';
  if(multiplicityMode!=='tray-grid'&&(/(?:固定|必须|正好|仅限)\s*(?:两|三|四|2|3|4)\s*(?:颗|个|件)/.test(textBlob)||/定位(?:两|三|2|3)(?:颗|个|件)/.test(textBlob)||/\b(?:count|num_parts|len\s*\([^)]+\))\s*==\s*[2-9]\b/.test(codeBlob))){
   warnings.push({code:'SAMPLE_OVERFIT_FIXED_COUNT',path:p,message:`节点 ${n.id} 疑似把样例图的偶然工件数量写死为固定前提；真实来图可能是 0、1、3、10 或更多独立工件。`,hint:'除非人类明确确认存在固定 rows×cols 物理治具（使用 tray-grid），否则应按 0..N 动态实例发现并逐件循环执行。',level:'warning'});
  }
  if(/\b(?:left|middle|right)_[a-zA-Z0-9]+/.test(codeBlob)||/['"]left['"]\s*,\s*['"]middle['"]\s*,\s*['"]right['"]/.test(codeBlob)){
   warnings.push({code:'SAMPLE_OVERFIT_POSITIONAL_KEYS',path:p,message:`节点 ${n.id} 使用了写死方位键（left/middle/right）组织多个工件，换图出现 1 颗或 10+ 颗时会失效。`,hint:'请使用一等字段 instanceId（以及可选 slot / instanceCondition / pose）表达独立工件实例。',level:'warning'});
  }
  if(Array.isArray(n.fieldTunables)){
   for(const [ti,spec]of n.fieldTunables.entries()){
    if(spec?.nodeId&&spec.nodeId!==n.id)add('FIELD_TUNABLE_CROSS_NODE',`${p}.fieldTunables.${ti}`,`节点 ${n.id} 的 fieldTunables 不可声明归属其他节点 (${spec.nodeId}) 的参数。`);
    if(typeof spec?.paramPath==='string'&&spec.paramPath.includes('.')&&spec.paramPath.split('.')[0]!==n.id)add('FIELD_TUNABLE_CROSS_NODE',`${p}.fieldTunables.${ti}`,`节点 ${n.id} 的 fieldTunables 路径 ${spec.paramPath} 必须以 ${n.id}. 开头，禁止跨节点混挂参数。`);
   }
  }
 }
 // Scheme-level visual observability lint: any node exposing tunable parameters MUST produce
 // visual evidence (its own image/layers output or a downstream node emitting structured layers/image)
 // so adjusting that parameter in Factory Setup ALWAYS produces visible feedback on the image.
 const collectNumericKeys=(obj,acc=[])=>{if(!obj||typeof obj!=='object'||Array.isArray(obj))return acc;for(const [k,v]of Object.entries(obj)){if(typeof v==='number'&&Number.isFinite(v))acc.push(k);else if(v&&typeof v==='object'&&!Array.isArray(v))collectNumericKeys(v,acc);}return acc;};
 const nodeHasVisualOutput=node=>{
  const outs=Array.isArray(node?.expected_outputs)?node.expected_outputs:[];
  if(outs.some(o=>o?.type==='image'))return true;
  if(typeof node?.code==='string'&&/\bsave_layers\s*\(|\bsave_image\s*\(/.test(node.code))return true;
  if(node?.nativePlan?.backend==='rust-native')return true;
  return false;
 };
 const downstreamReachable=startId=>{
  const seen=new Set([startId]),queue=[startId];
  while(queue.length){const cur=queue.shift();for(const e of edges){if(e?.from===cur&&!seen.has(e.to)){seen.add(e.to);queue.push(e.to);}}}
  return seen;
 };
 for(const [i,n]of nodes.entries()){
  const p=`operatorGraph.nodes.${i}`;
  const hasTunable=(Array.isArray(n.fieldTunables)&&n.fieldTunables.length>0)
   ||collectNumericKeys(n.parameters).some(k=>/(rim_gray_level|glue_edge_gradient|min_ridge_contrast|minRingBrightFrac|minSideBrightFrac|minRingContrastDelta|contrastOffset|pixelTolerancePx|seedLevel|minAreaPx|gray|thresh|level|bright|contrast|ridge|grad|gradient|tolerance)/i.test(k));
  if(!hasTunable)continue;
  const reach=downstreamReachable(n.id);
  const anyVisual=[...reach].some(rid=>nodeHasVisualOutput(byId.get(rid)));
  if(!anyVisual){
   warnings.push({code:'TUNABLE_NODE_NO_VISUAL_OUTPUT',path:`${p}.expected_outputs`,message:`节点 ${n.id} 开放了现场可调参数，但本节点及其下游均未输出图像或结构化矢量叠层（save_layers / save_image）；用户调参时无法在图中看到实际变化。`,hint:'请在本节点或下游节点输出对应检测特征的 save_layers（带 checkId/instanceId）或 save_image 结果图。',level:'warning'});
  }
 }
 if(multiplicityMode!=='single'&&nodes.length>1&&!nodes.some(n=>n.forEach||n.executionScope==='per-instance')){
  warnings.push({code:'MULTIPLICITY_PREFER_FOREACH',path:'operatorGraph.nodes',message:'多工件方案建议采用三段式图级循环（frame 定位 → per-instance ForEach 逐件循环 → frame-reduce 汇总），以获得宿主级单件异常隔离、避免重复转正与单件算子复用。',hint:'为逐件节点宣告 executionScope="per-instance" 与 forEach:{fromSlot, itemsPath}，并在 Python 中使用 for_each_instance(...)。',level:'warning'});
 }
 const producers=new Map();
 for(const [i,n] of nodes.entries())for(const output of Array.isArray(n.expected_outputs)?n.expected_outputs:[]){const prior=producers.get(output.id);if(prior&&prior!==n.id)warnings.push({code:'DUPLICATE_ARTIFACT_PRODUCER',path:`operatorGraph.nodes.${i}.expected_outputs`,message:`产物 ${output.id} 由 ${prior} 与 ${n.id} 重复命名；输入仍以 nodeId+artifactId 绑定，请改成节点内唯一名称。`,hint:'这是相容警告，不会把有明确 nodeId 的合法输入判成无效。',level:'warning'});else producers.set(output.id,n.id);}
 const edgeKeys=new Set();
 for(const [i,e] of edges.entries()){const key=`${e?.from}->${e?.to}`;if(edgeKeys.has(key))add('DUPLICATE_DEPENDENCY_EDGE',`operatorGraph.edges.${i}`,'同一依赖边不可重复宣告；重复边会造成追踪与编排歧义。');edgeKeys.add(key);}
 // Reverse edge-backing lint: every declared edge A -> B should carry real inputs,
 // conditional branch (`when`), alternative prerequisite (`prerequisites.anyOf`), or
 // parent/child grouping. Pure transitive ghost edges (A -> B with zero data/condition
 // when A -> ... -> B already exists) are rejected outright.
 const edgeHasBacking=edge=>{
  const target=byId.get(edge?.to),source=byId.get(edge?.from);
  if(!target||!source)return true;
  if(target.parentId===edge.from||source.parentId===edge.to)return true;
  if(target.when?.nodeId===edge.from)return true;
  if(Array.isArray(target.prerequisites?.anyOf)&&target.prerequisites.anyOf.includes(edge.from))return true;
  const ins=target.inputs&&typeof target.inputs==='object'&&!Array.isArray(target.inputs)?Object.values(target.inputs):[];
  return ins.some(inp=>inp&&typeof inp==='object'&&inp.nodeId===edge.from);
 };
 const hasAlternatePath=(fromId,toId,skipIdx)=>{
  const seen=new Set([fromId]),q=[fromId];
  while(q.length){
   const cur=q.shift();
   for(const [j,ed] of edges.entries()){
    if(j===skipIdx||ed?.from!==cur||!ids.has(ed.to))continue;
    if(ed.to===toId)return true;
    if(!seen.has(ed.to)){seen.add(ed.to);q.push(ed.to);}
   }
  }
  return false;
 };
 for(const [i,e] of edges.entries()){
  if(!e||!ids.has(e.from)||!ids.has(e.to)||e.from===e.to)continue;
  if(edgeHasBacking(e))continue;
  if(hasAlternatePath(e.from,e.to,i)){
   add('REDUNDANT_TRANSITIVE_EDGE',`operatorGraph.edges.${i}`,`依赖边 ${e.from} → ${e.to} 未传递任何 inputs 产物或条件，且两节点已存在其他间接路径，属于无效冗余边，请删除或补齐真实 inputs 绑定。`);
  }else{
   warnings.push({code:'UNBACKED_DEPENDENCY_EDGE',path:`operatorGraph.edges.${i}`,message:`依赖边 ${e.from} → ${e.to} 未绑定任何 inputs 产物或 when 条件；若存在真实数据传递请声明 inputs，否则删除空依赖边。`,hint:'每条依赖边应由真实的 inputs 产物绑定或 when/prerequisites 条件支撑，避免流程图出现无意义的「前提」连线。',level:'warning'});
  }
 }
 const contracts=compileDataContracts(scheme);errors.push(...contracts.errors);questions.push(...contracts.errors.map(e=>({id:`${e.code}:${e.path}`,code:e.code,path:e.path,question:e.message})));
 const visited=new Set(),order=[];while(order.length<nodes.length&&!errors.some(e=>e.code==='EDGE_INVALID')){const node=nodes.find(n=>!visited.has(n.id)&&edges.filter(e=>e.to===n.id).every(e=>visited.has(e.from)));if(!node){add('GRAPH_CYCLE','operatorGraph','完整方案含循环，无法编排执行。');break;}visited.add(node.id);order.push(node.id);}
 const metrics=new Set((Array.isArray(scheme.classificationSpec?.metrics)?scheme.classificationSpec.metrics:[]).filter(m=>m&&typeof m==='object').map(m=>m.id));
 for(const metric of metrics)if(!(Array.isArray(scheme.metricBindings)?scheme.metricBindings:[]).some(b=>b&&b.metric===metric&&ids.has(b.nodeId)&&typeof b.path==='string'))add('METRIC_BINDING_REQUIRED','metricBindings.'+metric,'分类量须明确引用某节点result路径。');
 for(const issue of decisionEvidenceIssues(scheme))add(issue.code,issue.path,issue.message);
 const lifecycle=errors.length?{ok:false,order,dependencies:[]}:lifecycleOrder(nodes,edges);if(!errors.length&&!lifecycle.ok)add('GROUP_LIFECYCLE_CYCLE','operatorGraph','父目的外部用户须等待其子节点；这些生命周期前提形成循环，请调整节点边界或依赖。');
 return {ok:errors.length===0,mode:'scheme',isDraft:false,schema:'agentcv-workpiece-plan-1',errors,questions,warnings:[...contracts.warnings,...warnings],order:lifecycle.ok?lifecycle.order:order,lifecycleDependencies:lifecycle.dependencies,version:'agentcv-purpose-compiler-2'};
}
