import {validateNodeDocumentation} from './node-documentation.js';
import {OPERATOR_REGISTRY,validatePipeline} from './pipeline-registry.js';

export const PIPELINE_EVIDENCE_SCHEMA='agentcv-pipeline-evidence-audit-1';
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
// Availability is independent of transport. Native references have already
// passed host file/PNG/hash verification; this checks that the saved descriptor
// still agrees with that receipt. Ownership remains the caller's scoped catalog.
export function hasVerifiedImagePixels(image){
  if(!object(image)||image.type!=='image')return false;
  if(image.dataURL||image.dataUrl)return true; // Existing inline execution transport.
  if(image.hostBytesVerified!==true||!Number.isSafeInteger(image.width)||image.width<1||!Number.isSafeInteger(image.height)||image.height<1||!Number.isSafeInteger(image.bytes)||image.bytes<1||!/^image\/[a-z0-9.+-]+$/i.test(image.mime||'')||!/^[a-f0-9]{64}$/.test(image.sha256||''))return false;
  const absolute=path=>typeof path==='string'&&path.length>1&&path.length<=4096&&!/[\x00-\x1f]/.test(path)&&(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(path))&&!path.split(/[\\/]/).includes('..');
  const reference=image.assetRef;
  if(reference!==undefined){
    if(!object(reference)||reference.sha256!==image.sha256||reference.mime!==image.mime||reference.size!==undefined&&reference.size!==image.bytes||reference.width!==undefined&&reference.width!==image.width||reference.height!==undefined&&reference.height!==image.height)return false;
    if(reference.$asset!==undefined){
      if(typeof reference.$asset!=='string'||!new RegExp('^assets/'+image.sha256+'\\.[a-z0-9]+$').test(reference.$asset)||reference.size!==image.bytes||reference.root!==undefined&&!absolute(reference.root))return false;
      return true;
    }
    if(reference.kind!=='algorithm-artifact'||!absolute(reference.path)||image.path!==undefined&&image.path!==reference.path)return false;
    return true;
  }
  return absolute(image.path);
}
const stable=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?`[${value.map(stable).join(',')}]`:`{${Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>`${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
// A deterministic consistency checksum, not a cryptographic signature or a proof of accuracy.
export function pipelineEvidenceFingerprint(value){let a=2166136261,b=2246822507;for(const byte of new TextEncoder().encode(stable(value))){a=Math.imul(a^byte,16777619);b=Math.imul(b^byte,3266489909);}return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');}
export const pipelineEvidenceBinding=result=>({runId:result?.runId,pipelineId:result?.pipelineId,pipelineRevision:result?.pipelineRevision,planFingerprint:result?.planFingerprint,imageSha256:result?.image?.sha256,sourceSha256:result?.image?.sourceSha256??null,imageWidth:result?.image?.width,imageHeight:result?.image?.height,pixelFingerprint:result?.image?.pixelFingerprint,resultStatus:result?.status,inputIdentityFingerprint:pipelineEvidenceFingerprint(result?.inputIdentity??null),calibrationFingerprint:pipelineEvidenceFingerprint(result?.calibration??null)});
export const pipelineTraceFingerprint=trace=>pipelineEvidenceFingerprint(Object.fromEntries(['id','op','version','inputs','status','parameters','parameterSources','parameterDerivations','outputSummary','error','featureStatus','justification'].filter(key=>trace[key]!==undefined).map(key=>[key,trace[key]])));
export const pipelineArtifactFingerprint=artifact=>pipelineEvidenceFingerprint(Object.fromEntries(Object.entries(artifact).filter(([key])=>!['binding','contentFingerprint'].includes(key))));
const ARTIFACT_TYPES=new Set(['file','evidence','image','mask','histogram','curves','contours','circles','points']);
const SOURCES=new Set(['agent-proposal','human-input','operator-default','data-derived','not-supplied']);
const RUNTIME_SOURCES=new Set(['agent','human','plan','operator-default','data-derived']);
const placeholder=/^(?:todo|tbd|n\/?a|待[补補](?:充)?|待填(?:[写寫])?|同上|略|[无無]|none|\.{2,}|…+|[-_]+)$/i;
const text=value=>typeof value==='string'&&value.trim().length>0&&value.length<=8000&&!placeholder.test(value.trim());
const issue=(code,nodeId,path,message,hint)=>({code,nodeId:typeof nodeId==='string'&&nodeId?nodeId:'$pipeline',path:path||'plan',message,hint});
const section=(status,errors=[],extra={})=>({status,...extra,errors});
function unknownFields(value,allowed,nodeId,path,errors){if(!object(value))return;for(const key of Object.keys(value))if(!allowed.includes(key))errors.push(issue('UNSUPPORTED_EVIDENCE_FIELD',nodeId,`${path}.${key}`,'依据字段不在规划合约内，规划不能声称已完成验证。','只提交原因、来源与待实算检查；完成状态由真实执行产生。'));}
function validateSelector(selector,nodeId,path,errors,{artifactOnly=false}={}){
  if(!object(selector)){errors.push(issue('EVIDENCE_SELECTOR_REQUIRED',nodeId,path,'需要结构化证据选择器。','使用 capabilities.evidenceContract 中的 artifact、gate 或 execution-status 范例。'));return;}
  if(selector.kind==='artifact'){
    unknownFields(selector,['kind','type','id'],nodeId,path,errors);
    if(!ARTIFACT_TYPES.has(selector.type))errors.push(issue('ARTIFACT_TYPE_INVALID',nodeId,`${path}.type`,'需要已注册的图像、曲线或数据产物类型。','从该算子的 evidenceArtifacts 选择 type。'));
    if(selector.id!==undefined&&(typeof selector.id!=='string'||!/^[A-Za-z][A-Za-z0-9_.:-]*$/.test(selector.id)))errors.push(issue('ARTIFACT_ID_INVALID',nodeId,`${path}.id`,'产物 id 必须是节点产物 id 或其后缀。','不要使用网址、文件路径或未运算的图片。'));
  }else if(!artifactOnly&&selector.kind==='gate'){
    unknownFields(selector,['kind','id'],nodeId,path,errors);if(!text(selector.id))errors.push(issue('GATE_ID_REQUIRED',nodeId,`${path}.id`,'需要具体的品质闸值 id。','使用该算子 evidenceGates 中的 id；不能以泛称「品质」代替。'));
  }else if(!artifactOnly&&selector.kind==='execution-status'){
    unknownFields(selector,['kind','allowed'],nodeId,path,errors);if(!Array.isArray(selector.allowed)||!selector.allowed.length||selector.allowed.some(value=>!['OK','FAILED','SKIPPED'].includes(value)))errors.push(issue('EXECUTION_STATUS_INVALID',nodeId,`${path}.allowed`,'执行状态允许值无效。','例如 {kind:"execution-status",allowed:["OK"]}；它只验证执行状态，不代表量测正确。'));
  }else errors.push(issue('EVIDENCE_SELECTOR_KIND',nodeId,`${path}.kind`,artifactOnly?'工具预期证据必须引用实际产物。':'不支持的检查类型。',artifactOnly?'使用 {kind:"artifact",type:"evidence"} 或具体产物。':'仅支持 artifact、gate、execution-status。'));
}
const canonicalSource=source=>['human','user','human-input'].includes(source)?'human-input':['agent','agent-proposal'].includes(source)?'agent-proposal':source==='operator-default'||source==='engineering_default'?'operator-default':source==='data-derived'||source==='computed_from_pixels'?'data-derived':null;
export function expectedPipelineParameterSource(node,plan,name){
  if(Object.hasOwn(node.params||{},name))return canonicalSource(node.parameterSources?.[name]||node.provenance?.source||plan.provenance?.source)||'agent-proposal';
  const origin=OPERATOR_REGISTRY[node.op]?.parameterOrigins?.[name];
  return origin?.whenOmitted||'operator-default';
}

// Authoring prose is optional and free-form; graph and explicit references remain checked.
export function validatePipelineEvidenceProposal(plan){
 const graph=validatePipeline(plan),errors=[...graph.errors],nodes=[];
 for(const node of Array.isArray(plan?.nodes)?plan.nodes:[]){
  if(!object(node))continue;
  const start=errors.length;
  try{validateNodeDocumentation(node.documentation);}catch(error){errors.push(issue('DOCUMENTATION_INVALID',node.id,'documentation',error.message));}
  if(plan.provenance?.source==='agent'&&node.provenance?.source!==undefined&&node.provenance.source!=='agent')errors.push(issue('NODE_SOURCE_MISMATCH',node.id,'provenance.source','Agent 提交的步骤不能宣告为人工来源。'));
  const registry=OPERATOR_REGISTRY[node.op]||{};
  const audit=validateOperationEvidenceJustification(node.justification,{nodeId:node.id,evidenceArtifacts:registry.evidenceArtifacts||[],gateIds:registry.evidenceGates||[]});
  errors.push(...audit.errors);
  nodes.push({...audit,nodeId:node.id,errors:errors.slice(start)});
 }
 return {schema:PIPELINE_EVIDENCE_SCHEMA,phase:'planning',valid:!errors.length,status:errors.length?'MISSING':'READY_FOR_TRIAL',delivered:false,actualEvidence:'PENDING',nodes,errors};
}

export class PipelineEvidenceContractError extends Error{
  constructor(code,audit,message){super(message||`${code}: ${audit.errors.map(error=>error.message).join('；')}`);this.name='PipelineEvidenceContractError';this.code=code;this.audit=audit;this.validation=audit;this.errors=audit.errors;this.details={errors:audit.errors,status:audit.status};this.retryable=true;}
}
export function assertPipelineEvidenceProposal(plan){const audit=validatePipelineEvidenceProposal(plan);if(!audit.valid)throw new PipelineEvidenceContractError('PIPELINE_EVIDENCE_PROPOSAL_REJECTED',audit);return audit;}

// Non-pipeline tools supply their own real catalog and provenance. This validates
// promises only; it neither impersonates a registered op nor creates run evidence.
export function validateOperationEvidenceJustification(justification,{nodeId='operation',requiredParameters=[],evidenceArtifacts=[],gateIds=[],allowVisuals=false,requireVisualPixels=false,evidenceVisuals=[]}={}){
  const errors=[],base=`operations.${nodeId}.justification`,sections={};
  const selector=(value,path,artifactOnly=false)=>{
    // Registered operators/edge shortcuts retain their strict selectors. Only
    // programmable callers opt into authored captions and dedicated visuals.
    const plain=allowVisuals&&object(value)?Object.fromEntries(Object.entries(value).filter(([key])=>!['caption','visuals'].includes(key))):value;
    validateSelector(plain,nodeId,path,errors,{artifactOnly});
    if(allowVisuals&&object(value)){
      if(value.caption!==undefined&&!text(value.caption))errors.push(issue('EVIDENCE_CAPTION_REQUIRED',nodeId,`${path}.caption`,'图像说明不可空白或占位。','指出本图可观察的位置与支持的具体主张。'));
      if(value.visuals!==undefined){
        if(!Array.isArray(value.visuals)||!value.visuals.length||value.visuals.length>12)errors.push(issue('EVIDENCE_VISUALS_INVALID',nodeId,`${path}.visuals`,'专用依据图必须为1–12项。','引用本次本步save_image产生的图，不能放网址或其他步骤产物。'));
        else for(const [index,visual] of value.visuals.entries()){
          const vp=`${path}.visuals[${index}]`;
          unknownFields(visual,['id','caption','kind'],nodeId,vp,errors);
          if(!object(visual)||!text(visual.caption))errors.push(issue('EVIDENCE_CAPTION_REQUIRED',nodeId,`${vp}.caption`,'缺少这张专用图支持主张的说明。','说明颜色、坐标或对比如何支持结论；不能只写工具名称。'));
          const kind=visual?.kind||'artifact';
          if(!['artifact','project-image','canvas-asset'].includes(kind))errors.push(issue('EVIDENCE_VISUAL_KIND_INVALID',nodeId,`${vp}.kind`,'专用依据图来源类型无效。','使用 artifact、project-image 或 canvas-asset。'));
          const image=kind==='artifact'?evidenceArtifacts.find(artifact=>artifact.type==='image'&&artifact.id===visual?.id):evidenceVisuals.find(candidate=>candidate.kind===kind&&candidate.id===visual?.id);
          if(!image||requireVisualPixels&&!hasVerifiedImagePixels(image))errors.push(issue('EVIDENCE_VISUAL_UNAVAILABLE',nodeId,`${vp}.id`,'专用依据图不存在、像素未核验，或不属于本次可追溯来源。','可引用本步实算图，或引用目前项目中已存在的 project-image / canvas-asset；文档应说明这张图支持的具体主张。'));
        }
      }
    }
    if(value?.kind==='artifact'&&!evidenceArtifacts.some(artifact=>artifact.type===value.type&&(!value.id||artifact.id===value.id||`${nodeId}:${artifact.id}`===value.id)))errors.push(issue('ARTIFACT_SELECTOR_UNSUPPORTED',nodeId,path,'此工具没有宣告这个真实产物 id/类型。','从工具的 evidenceArtifacts 选择；此处只是待执行承诺，不是已产生证据。'));
    if(value?.kind==='gate'&&!gateIds.includes(value.id))errors.push(issue('GATE_SELECTOR_UNSUPPORTED',nodeId,path,'此工具没有宣告这个品质 gate。','使用工具真实 gateIds；不可把描述文字当成已执行检查。'));
  };
  // Old structured explanations stay readable. Only explicit references are
  // validated; missing prose, sections, per-parameter rows or images are not faults.
  if(justification!==undefined&&justification!==null&&!object(justification))errors.push(issue('JUSTIFICATION_INVALID',nodeId,base,'旧版说明必须为对象。'));
  for(const [i,value] of (Array.isArray(justification?.tool?.expectedEvidence)?justification.tool.expectedEvidence:[]).entries())selector(value,`${base}.tool.expectedEvidence[${i}]`,true);
  for(const [i,row] of (Array.isArray(justification?.parameters)?justification.parameters:[]).entries())if(row?.verification)selector(row.verification,`${base}.parameters[${i}].verification`);
  for(const [i,row] of (Array.isArray(justification?.boundaries)?justification.boundaries:[]).entries())if(row?.check)selector(row.check,`${base}.boundaries[${i}].check`);
  for(const key of ['tool','parameters','boundaries'])sections[key]=section(errors.length?'MISSING':'PLANNED');
  return {schema:PIPELINE_EVIDENCE_SCHEMA,phase:'planning',nodeId,status:errors.length?'MISSING':'READY_FOR_TRIAL',valid:errors.length===0,delivered:false,actualEvidence:'PENDING',sections,errors};
}

function refsIn(value,visit,path='',depth=0){if(!value||typeof value!=='object'||depth>32)return;for(const [key,entry] of Object.entries(value)){const p=path?`${path}.${key}`:key;if(key==='evidenceRefs'){visit(entry,p,true);}else if(key==='evidenceRef'||key==='baseCurveRef'){if(entry!==null&&entry!==undefined)visit([entry],p,false);}else refsIn(entry,visit,p,depth+1);}}
const same=(a,b)=>stable(a)===stable(b);
function resolves(selector,trace){
  if(selector?.kind==='artifact')return (Array.isArray(trace.artifacts)?trace.artifacts:[]).filter(artifact=>artifact.type===selector.type&&(!selector.id||artifact.id===selector.id||artifact.id===`${trace.id}:${selector.id}`)).map(artifact=>artifact.id);
  if(selector?.kind==='gate')return (Array.isArray(trace.decision?.gates)?trace.decision.gates:[]).filter(gate=>gate?.id===selector.id).map(gate=>`gate:${gate.id}`);
  if(selector?.kind==='execution-status')return selector.allowed?.includes(trace.status)?[`execution:${trace.id}:${trace.status}`]:[];
  return [];
}

export function auditPipelineEvidenceDelivery(plan,result){
  const proposal=validatePipelineEvidenceProposal(plan),errors=[...proposal.errors],nodes=[],binding=pipelineEvidenceBinding(result);
  const fail=(code,nodeId,path,message,hint='重新以目前图像与方案实算；不能沿用或补造历史证据。')=>errors.push(issue(code,nodeId,path,message,hint));
  if(!object(result)||!Array.isArray(result.nodes)){fail('RUN_REQUIRED',null,'result','尚无真实执行结果。');return {schema:PIPELINE_EVIDENCE_SCHEMA,phase:'delivery',status:'INCOMPLETE',delivered:false,proposalStatus:proposal.status,binding,nodes,errors};}
  if(!Array.isArray(result.artifacts)||result.artifacts.some(artifact=>!object(artifact))||result.nodes.some(trace=>!object(trace)||!Array.isArray(trace.artifacts)||trace.artifacts.some(artifact=>!object(artifact)))){
    fail('RUN_STRUCTURE_INVALID',null,'result.nodes','执行步骤与产物目录结构无效，无法核验来源。');return {schema:PIPELINE_EVIDENCE_SCHEMA,phase:'delivery',status:'INCOMPLETE',delivered:false,proposalStatus:proposal.status,binding,nodes,errors};
  }
  if(typeof result.runId!=='string'||!result.runId||typeof result.image?.sha256!=='string'||!/^[a-f0-9]{64}$/.test(result.image.sha256)||!result.completedAt)fail('RUN_BINDING_MISSING',null,'result.evidenceBinding','结果缺少 run、完成时间或实际像素 SHA-256。');
  if(result.pipelineId!==plan?.id||result.pipelineRevision!==plan?.revision||result.planFingerprint!==pipelineEvidenceFingerprint(plan))fail('STALE_PLAN_BINDING',null,'result.planFingerprint','结果不属于目前方案内容及版本。');
  if(!same(result.evidenceBinding,binding))fail('RUN_BINDING_MISMATCH',null,'result.evidenceBinding','结果的 run、图像或输入身分已不符合实算绑定。');
  const byId=new Map(),allArtifacts=new Map();
  for(const trace of result.nodes){if(byId.has(trace.id))fail('TRACE_DUPLICATE',trace.id,'result.nodes','同一步有重复执行记录。');byId.set(trace.id,trace);}
  const observedMeasurements=Object.assign({},...result.nodes.filter(trace=>object(trace.outputSummary?.measurements)).map(trace=>trace.outputSummary.measurements));
  if(!same(result.measurements,observedMeasurements))fail('MEASUREMENTS_EVIDENCE_MISMATCH',null,'result.measurements','顶层量测与本次实算步骤的保存输出不一致。');
  const evaluation=result.nodes.filter(trace=>trace.op==='rules.evaluate'&&trace.status==='OK').at(-1)?.artifacts?.find(artifact=>artifact.id.endsWith(':rule-evaluation'))?.data;
  if(evaluation&&!same(result.classification,evaluation))fail('CLASSIFICATION_EVIDENCE_MISMATCH',null,'result.classification','分类与本次真实规则求值产物不一致。');
  for(const artifact of result.artifacts||[]){if(allArtifacts.has(artifact.id))fail('ARTIFACT_DUPLICATE',artifact.nodeId,'result.artifacts','产物 id 重复。');allArtifacts.set(artifact.id,artifact);if(!byId.has(artifact.nodeId))fail('ARTIFACT_OWNER_MISSING',artifact.nodeId,'result.artifacts','产物没有实际执行步骤来源。');}
  const planNodes=Array.isArray(plan?.nodes)?plan.nodes:[];
  for(const trace of result.nodes)if(!planNodes.some(node=>node?.id===trace?.id))fail('TRACE_UNEXPECTED',trace?.id,'result.nodes','结果含有目前方案不存在的步骤。');
  for(const [index,node] of planNodes.entries()){
    if(!object(node))continue;
    const nodeId=node.id,trace=byId.get(nodeId),path=`result.nodes.${nodeId}`,start=errors.length,nodeProposal=proposal.nodes.find(row=>row.nodeId===nodeId),author=node.justification,authorParameters=Array.isArray(author?.parameters)?author.parameters.filter(object):[],authorBoundaries=Array.isArray(author?.boundaries)?author.boundaries.filter(object):[];
    const baseErrors=proposal.errors.filter(error=>error.nodeId===nodeId);
    if(!trace){fail('TRACE_MISSING',nodeId,path,'此步没有实际执行记录。');nodes.push({nodeId,status:'INCOMPLETE',delivered:false,sections:{tool:section('INCOMPLETE'),parameters:section('INCOMPLETE',[],{rows:[]}),boundaries:section('INCOMPLETE',[],{rows:[]})},errors:[...baseErrors,...errors.slice(start)]});continue;}
    const executionDiagnostic=trace.status!=='OK'||!!trace.featureStatus&&!['OK','SUCCESS','VALID','MEASURED'].includes(String(trace.featureStatus).toUpperCase());
    let diagnostic=executionDiagnostic||node.op==='rules.evaluate'&&result.classification?.status==='UNKNOWN';
    const expectedBinding={...binding,nodeId},decision=trace.decision;
    if(!same(trace.justification,node.justification))fail('AUTHOR_JUSTIFICATION_MISMATCH',nodeId,`${path}.justification`,'本次执行保存的作者依据与目前方案不同。');
    if(trace.op!==node.op||trace.version!==node.version||!same(trace.inputs,node.inputs))fail('TRACE_OPERATOR_MISMATCH',nodeId,path,'实算算子、版本或输入引用与方案不同。');
    if(!same(trace.evidenceBinding,expectedBinding)||!same(decision?.binding,expectedBinding))fail('TRACE_BINDING_MISMATCH',nodeId,`${path}.evidenceBinding`,'此步的实算依据被替换或属于不同 run/图像/方案。');
    if(trace.executionFingerprint!==pipelineTraceFingerprint(trace))fail('TRACE_CONTENT_CHANGED',nodeId,path,'参数、执行状态或输出摘要已在实算后改动。');
    if(!['OK','FAILED','SKIPPED'].includes(trace.status))fail('EXECUTION_STATUS_INVALID',nodeId,`${path}.status`,'步骤执行状态无效。');
    if(trace.status!=='OK'&&(!text(trace.error?.code)||!text(trace.error?.message)))fail('DIAGNOSTIC_REASON_MISSING',nodeId,`${path}.error`,'失败/跳过步骤需要真实诊断原因。');
    const localIds=new Set();
    for(const artifact of trace.artifacts||[]){
      if(localIds.has(artifact.id))fail('ARTIFACT_DUPLICATE',nodeId,`${path}.artifacts`,'同一步产物 id 重复。');localIds.add(artifact.id);
      if(!ARTIFACT_TYPES.has(artifact.type)||artifact.nodeId!==nodeId||!artifact.id?.startsWith(`${nodeId}:`))fail('ARTIFACT_IDENTITY_INVALID',nodeId,`${path}.artifacts`,'产物类型或所属步骤无效。');
      if(!OPERATOR_REGISTRY[node.op]?.evidenceArtifacts?.some(entry=>artifact.id===`${nodeId}:${entry.id}`&&artifact.type===entry.type))fail('ARTIFACT_OPERATOR_MISMATCH',nodeId,`${path}.artifacts.${artifact.id}`,'产物 id/类型不在该版本算子的真实产物目录中。');
      if(!same(artifact.binding,expectedBinding))fail('ARTIFACT_BINDING_MISMATCH',nodeId,`${path}.artifacts.${artifact.id}.binding`,'产物不属于此步目前的实算 run。');
      if(artifact.contentFingerprint!==pipelineArtifactFingerprint(artifact))fail('ARTIFACT_CONTENT_CHANGED',nodeId,`${path}.artifacts.${artifact.id}`,'产物像素/曲线/数据已在实算后变更。');
      if(!same(allArtifacts.get(artifact.id),artifact))fail('ARTIFACT_CATALOG_MISMATCH',nodeId,`${path}.artifacts.${artifact.id}`,'全局产物目录与此步实算产物不一致。');
    }
    for(const artifact of result.artifacts||[])if(artifact.nodeId===nodeId&&!localIds.has(artifact.id))fail('ARTIFACT_UNEXPECTED',nodeId,'result.artifacts','全局目录含没有步骤来源的产物。');
    if(!object(decision)||decision.schema!=='agentcv-node-decision-1'||decision.executionStatus!==trace.status)fail('DECISION_REQUIRED',nodeId,`${path}.decision`,'缺少此步的真实决策依据或状态不一致。');
    if(trace.decisionFingerprint!==pipelineEvidenceFingerprint(decision??null))fail('DECISION_CONTENT_CHANGED',nodeId,`${path}.decision`,'工具/参数/品质闸值/边界记录已在实算后改动。');
    refsIn(decision,(refs,rp)=>{if(!Array.isArray(refs)||refs.some(ref=>typeof ref!=='string'||!localIds.has(ref)))fail('EVIDENCE_REFERENCE_INVALID',nodeId,`${path}.decision.${rp}`,'证据引用没有指向此步实际产物。','使用此 run 的本步 artifact id；不能引用网址或另一张图的数据。');});
    const toolStart=errors.length,toolRefs=[];
    const declaredToolSource=plan?.provenance?.source==='agent'?'agent':canonicalSource(node.provenance?.source||plan?.provenance?.source),expectedToolSource=({'agent-proposal':'agent','human-input':'human','operator-default':'operator-default','data-derived':'data-derived',agent:'agent'})[declaredToolSource]||'plan';
    if(decision?.toolChoice?.source!==expectedToolSource||decision?.toolChoice?.setBy!==expectedToolSource)fail('TOOL_SOURCE_MISMATCH',nodeId,`${path}.decision.toolChoice.source`,'工具选择的来源或设置者与宿主保存的作者来源不符。','不能把 Agent 提案冒称人工选定；以宿主记录的来源重新实算。');
    if(!text(decision?.toolChoice?.reason)||decision?.toolChoice?.op!==node.op||!RUNTIME_SOURCES.has(decision?.toolChoice?.source)||!object(decision?.toolChoice?.comparison))fail('TOOL_EXECUTION_EVIDENCE_MISSING',nodeId,`${path}.decision.toolChoice`,'执行记录缺少工具来源、原因或比较状态。');
    if(!executionDiagnostic&&(!Array.isArray(decision?.evidenceRefs)||!decision.evidenceRefs.length))fail('TOOL_ACTUAL_EVIDENCE_MISSING',nodeId,`${path}.decision.evidenceRefs`,'此步成功执行却没有实际产物引用。');
    for(const [i,selector] of (Array.isArray(author?.tool?.expectedEvidence)?author.tool.expectedEvidence:[]).entries()){
      const refs=resolves(selector,trace);toolRefs.push(...refs);if(!refs.length&&!executionDiagnostic)fail('EXPECTED_ARTIFACT_MISSING',nodeId,`nodes[${index}].justification.tool.expectedEvidence[${i}]`,'工具没有产生规划承诺的实际证据。','修正方案选择器或算法，再以新版方案重新实算；不能补造图片。');
    }
    const toolErrors=[...(nodeProposal?.sections.tool.errors||[]),...errors.slice(toolStart)],parameterStart=errors.length,rows=[],choices=Array.isArray(decision?.parameterChoices)?decision.parameterChoices:[],choiceNames=new Set();
    if(!Array.isArray(decision?.parameterChoices))fail('PARAMETER_CHOICES_REQUIRED',nodeId,`${path}.decision.parameterChoices`,'缺少全量参数决策记录。');
    for(const choice of choices){
      if(!object(choice)){fail('PARAMETER_CHOICE_INVALID',nodeId,`${path}.decision.parameterChoices`,'参数决策必须是结构化对象。');continue;}
      const rp=`${path}.decision.parameterChoices.${choice?.name}`,rowStart=errors.length,authored=authorParameters.find(row=>row.name===choice?.name),rootAuthored=authorParameters.find(row=>row.name===choice?.name?.split(/[.\[]/)[0]);
      if(!text(choice?.name)||choiceNames.has(choice.name))fail('PARAMETER_CHOICE_INVALID',nodeId,rp,'参数决策名称缺失或重复。');choiceNames.add(choice?.name);
      if(!text(choice?.reason)||!RUNTIME_SOURCES.has(choice?.source)||!RUNTIME_SOURCES.has(choice?.setBy)||!RUNTIME_SOURCES.has(choice?.derivation?.source)||!object(choice?.comparison)||typeof choice.comparison.performed!=='boolean'||typeof choice.comparison.optimizationPerformed!=='boolean')fail('PARAMETER_RUNTIME_EVIDENCE_MISSING',nodeId,rp,'参数缺少真实来源、推导、原因或比较状态。');
      if(!executionDiagnostic&&(!Array.isArray(choice?.evidenceRefs)||!choice.evidenceRefs.length))fail('PARAMETER_ACTUAL_EVIDENCE_MISSING',nodeId,`${rp}.evidenceRefs`,'实际参数没有绑定到本步实算产物。');
      if(Object.hasOwn(trace.parameters||{},choice.name)&&!same(choice.value,trace.parameters[choice.name]))fail('PARAMETER_VALUE_MISMATCH',nodeId,`${rp}.value`,'决策中的参数值与实际执行参数不同。');
      if(authored){
        const actual=choice.status==='not-supplied'?'not-supplied':canonicalSource(choice.source),passThrough=choice.method==='binary-input-pass-through'&&authored.source==='data-derived';
        if(!executionDiagnostic&&!passThrough&&actual!==authored.source)fail('PARAMETER_ACTUAL_SOURCE_MISMATCH',nodeId,`${rp}.source`,`作者宣告 ${authored.source}，实际执行来源为 ${actual}。`,'更正宣告并重新提交；不得把 Agent 提案冒称人工规格或把默认冒称图像最优。');
      }
      const verificationSelector=(authored||rootAuthored)?.verification,verification=resolves(verificationSelector,trace),verificationGate=verificationSelector?.kind==='gate'&&Array.isArray(decision?.gates)?decision.gates.find(gate=>gate?.id===verificationSelector.id):null,verificationPending=verificationGate&&['NOT_EVALUATED','NOT_APPLICABLE'].includes(verificationGate.status);
      if(verificationPending||verificationGate?.status==='FAIL')diagnostic=true;
      if((authored||rootAuthored)&&!verification.length&&!executionDiagnostic)fail('PARAMETER_VERIFICATION_MISSING',nodeId,rp,'参数承诺的验证方式在此 run 无可对应的真实记录。','选择已注册产物或实际品质 gate，不可宣称已完成不存在的比较。');
      const rowErrors=errors.slice(rowStart);rows.push({name:choice.name,status:rowErrors.length?'INCOMPLETE':trace.status==='SKIPPED'||verificationPending?'NOT_EVALUATED':'COMPLETE',source:choice.source,declaredSource:authored?.source??null,justificationSource:authored||rootAuthored?'author-proposal':'runtime-derivation',evidenceRefs:[...new Set([...(choice.evidenceRefs||[]),...verification])],errors:rowErrors});
    }
    for(const name of Object.keys(trace.parameters||{}))if(!choiceNames.has(name))fail('PARAMETER_RUNTIME_COVERAGE_MISSING',nodeId,`${path}.decision.parameterChoices.${name}`,`实际执行参数 ${name} 没有决策依据。`,'必须覆盖全部有效参数，不仅是公开设置项。');
    for(const row of authorParameters)if(!choiceNames.has(row.name)){
      const rp=`nodes[${index}].justification.parameters.${row.name}`,rowStart=errors.length;
      if(row.source!=='not-supplied'&&!executionDiagnostic)fail('PARAMETER_NOT_EXECUTED',nodeId,rp,'规划宣告的参数没有实际执行记录。');
      const refs=resolves(row.verification,trace);if(!executionDiagnostic&&!refs.length)fail('PARAMETER_VERIFICATION_MISSING',nodeId,rp,'未提供参数的状态没有对应实际检查记录。');
      rows.push({name:row.name,status:errors.length>rowStart?'INCOMPLETE':diagnostic?'NOT_EVALUATED':'COMPLETE',source:row.source,declaredSource:row.source,justificationSource:'author-proposal',evidenceRefs:refs,errors:errors.slice(rowStart)});
    }
    const parameterErrors=[...(nodeProposal?.sections.parameters.errors||[]),...errors.slice(parameterStart)],boundaryStart=errors.length,boundaryRows=[];
    if(!Array.isArray(decision?.gates)||!Array.isArray(decision?.boundaries)||!decision.boundaries.length)fail('BOUNDARY_RUNTIME_EVIDENCE_MISSING',nodeId,`${path}.decision.boundaries`,'缺少实际品质闸值数组与适用边界记录。');
    const gates=Array.isArray(decision?.gates)?decision.gates:[],runtimeBoundaries=Array.isArray(decision?.boundaries)?decision.boundaries:[];
    if(trace.status==='OK')for(const id of OPERATOR_REGISTRY[node.op]?.evidenceGates||[])if(!gates.some(gate=>gate?.id===id))fail('GATE_COVERAGE_MISSING',nodeId,`${path}.decision.gates.${id}`,'此算子实际应记录的品质闸值缺失。','即使条件未达或不适用，也须保留真实 NOT_EVALUATED/NOT_APPLICABLE，不能删掉失败检查。');
    for(const gate of gates){
      const gp=`${path}.decision.gates.${gate?.id}`;
      if(!text(gate?.id)||!text(gate?.reason)||!['PASS','FAIL','NOT_EVALUATED','NOT_APPLICABLE'].includes(gate?.status)||!Array.isArray(gate.evidenceRefs)||!gate.evidenceRefs.length||!RUNTIME_SOURCES.has(gate.source))fail('GATE_EVIDENCE_INVALID',nodeId,gp,'品质闸值缺少真实状态、来源、原因或产物引用。');
      if(['PASS','FAIL'].includes(gate?.status)&&(gate.actual===null||gate.actual===undefined||gate.threshold===null||gate.threshold===undefined))fail('GATE_VALUE_MISSING',nodeId,gp,'已执行的 PASS/FAIL gate 缺少真实观测值或门槛。');
    }
    for(const boundary of runtimeBoundaries)if(!text(boundary?.code)||!text(boundary?.message)||!Array.isArray(boundary.evidenceRefs))fail('BOUNDARY_RUNTIME_INVALID',nodeId,`${path}.decision.boundaries`,'适用边界需要具体代码、限制与证据引用数组。');
    for(const [i,boundary] of authorBoundaries.entries()){
      const rowStart=errors.length,refs=resolves(boundary.check,trace),gate=boundary.check?.kind==='gate'?gates.find(entry=>entry?.id===boundary.check.id):null;
      if(!refs.length&&!executionDiagnostic)fail('BOUNDARY_CHECK_MISSING',nodeId,`nodes[${index}].justification.boundaries[${i}].check`,'宣告的适用边界在此 run 没有可验证记录。','使用实际产物/已存在 gate 或执行状态检查；不得以说明文字代替。');
      const notEvaluated=!refs.length||gate&&['NOT_EVALUATED','NOT_APPLICABLE'].includes(gate.status);
      if(notEvaluated||gate?.status==='FAIL')diagnostic=true;
      boundaryRows.push({index:i,status:errors.length>rowStart?'INCOMPLETE':notEvaluated?'NOT_EVALUATED':'COMPLETE',condition:boundary.condition,onFailure:boundary.onFailure,evidenceRefs:refs,observedStatus:gate?.status??(refs.length?'RECORDED':'NOT_EVALUATED'),errors:errors.slice(rowStart)});
    }
    const boundaryErrors=[...(nodeProposal?.sections.boundaries.errors||[]),...errors.slice(boundaryStart)],nodeErrors=[...baseErrors,...errors.slice(start)],state=nodeErrors.length?'INCOMPLETE':diagnostic?'DIAGNOSTIC_ONLY':'DELIVERED';
    nodes.push({nodeId,status:state,delivered:state==='DELIVERED',executionStatus:trace.status,featureStatus:trace.featureStatus??null,sections:{tool:section(toolErrors.length?'INCOMPLETE':trace.status==='SKIPPED'||!toolRefs.length?'NOT_EVALUATED':'COMPLETE',toolErrors,{reasonSource:'author-proposal',artifactRefs:[...new Set(toolRefs)]}),parameters:section(parameterErrors.length?'INCOMPLETE':trace.status==='SKIPPED'||rows.some(row=>row.status==='NOT_EVALUATED')?'NOT_EVALUATED':'COMPLETE',parameterErrors,{rows}),boundaries:section(boundaryErrors.length?'INCOMPLETE':trace.status==='SKIPPED'||boundaryRows.some(row=>row.status==='NOT_EVALUATED')?'NOT_EVALUATED':'COMPLETE',boundaryErrors,{rows:boundaryRows})},errors:nodeErrors});
  }
  const status=errors.length?'INCOMPLETE':nodes.some(node=>node.status==='DIAGNOSTIC_ONLY')||result.classification?.status==='UNKNOWN'?'DIAGNOSTIC_ONLY':'DELIVERED';
  const blockers=nodes.filter(node=>node.status==='DIAGNOSTIC_ONLY').map(node=>issue('NODE_DIAGNOSTIC_ONLY',node.nodeId,`result.nodes.${node.nodeId}`,'此步仅有失败、未验证前提或不适用条件的诊断，尚未交付。','查看真实失败原因与边界；更正方案/输入或请工程师确认后重新实算。'));
  if(result.classification?.status==='UNKNOWN')blockers.push(issue('CLASSIFICATION_UNRESOLVED','$pipeline','result.classification',`分类仍为 UNKNOWN（${result.classification.reason||'原因待查'}），不可称全流程已交付。`,'保留量测；若缺规格则由工程师提供，不得从影像或默认猜测公差。'));
  return {schema:PIPELINE_EVIDENCE_SCHEMA,phase:'delivery',status,delivered:status==='DELIVERED',proposalStatus:proposal.status,binding,nodes,errors,blockers,note:'交付合约只验证依据完整性、实算来源与版本一致；不代表量测正确率、跨图稳定性或工业验收通过。'};
}
export function assertPipelineEvidenceDelivery(plan,result){const audit=auditPipelineEvidenceDelivery(plan,result);if(!audit.delivered)throw new PipelineEvidenceContractError('PIPELINE_EVIDENCE_DELIVERY_REJECTED',{...audit,errors:audit.errors.length?audit.errors:audit.blockers});return audit;}
