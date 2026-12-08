import {recordedDuration} from './flow-node-presentation.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
import {activeWorkpieceExecution,workpieceArtifactPixel,completedWorkpiece,retainedWorkpieceOutput} from './workpiece-live-state.js';
import {addWorkpieceBoundaries} from './workpiece-flow-boundaries.js';
import {aggregatePurposeStates} from './workpiece-lifecycle.js';
// Compose only the executions recorded by the current scheme acceptance. A
// declared edge alone is not evidence that data crossed between two executions.
import {buildProgramFlow,programFlowNode} from './program-flow.js';
import {schemeFingerprint} from './purpose-compiler.js';
import {algorithmRunCurrent} from './algorithm-workspace.js';
const list=value=>Array.isArray(value)?value:[];
const key=(runId,instanceId)=>`${runId}::${instanceId}`;
const unavailable=(reason,message)=>({available:false,reason,message});
function hydrateArtifacts(project,unitId,run){
 if(!run)return [];
 return list(run.artifacts).map(artifact=>{
  const dataURL=artifact.dataURL||artifact.dataUrl||workpieceArtifactPixel(project,unitId,run.runId,artifact.id);
  return dataURL?{...artifact,dataURL,dataUrl:dataURL}:artifact;
 });
}
function currentRun(project,data,run,basis){
 if(run.mode!=='scheme'||run.isDraft||run.sourceBinding?.schemeFingerprint!==basis)return false;
 if(typeof project.pixels?.get==='function'){try{return algorithmRunCurrent(project,run)}catch{return false}}
 return run.sourceBinding?.workflowRevision===data.workflow?.revision&&list(run.sourceBinding?.images).length>0&&run.sourceBinding.images.every(binding=>list(data.images).some(image=>image.id===binding.imageId&&image.sha256===binding.imageSha256&&image.width===binding.width&&image.height===binding.height));
}
function workpieceFlow(project,runId){
 const data=project.data||project,scheme=data.purposeScheme,basis=schemeFingerprint(scheme),meaningCurrent=auditSchemeUnderstanding(project,scheme).ok,executions=list(data.datasetExecutions).filter(e=>e.schemeFingerprint===basis&&(runId||meaningCurrent)),selection=project.inspectionSelection||data.inspectionSelection;
 const activeId=project.image?.id||data.activeId,selectedRecord=selection?.record;
 const live=activeWorkpieceExecution(project),liveCurrent=meaningCurrent&&live?.schemeFingerprint===basis&&(!runId||list(live.runIds).includes(runId));
 const completed=completedWorkpiece(project),display=meaningCurrent&&completed?.schemeFingerprint===basis?completed:null,retained=!runId&&meaningCurrent?retainedWorkpieceOutput(project):null,latest=executions.at(-1);
 let execution,unit,displayRuns;
 if(liveCurrent){execution=executions.find(e=>e.id===live.executionId)||{id:live.executionId};unit={...live,execution:{status:'RUNNING'}};}
 else if(!runId&&display&&(retained?.unitId===display.record.unitId||latest?.id===display.executionId)){
  // Auto advance prepares a different input. The graph still describes the
  // completed workpiece, including its measured times and evicted run rows.
  execution=executions.find(e=>e.id===display.executionId)||{id:display.executionId};unit=display.record;displayRuns=display.runs;
 }
 else {
  // A normal view belongs to the active workpiece. Only an explicit runId
  // requests history; merely opening a saved record must not override selection.
  const matches=u=>runId?list(u.runIds).includes(runId):list(u.imageIds).includes(retained?.imageId||activeId);
  execution=executions.findLast(e=>list(e.units).some(matches));
  unit=list(execution?.units).findLast(matches);
  if(unit&&selection?.executionId===execution.id&&selection?.unitId===unit.unitId&&selectedRecord?.unitId===unit.unitId&&selectedRecord.schemeFingerprint===basis&&matches(selectedRecord))unit={...unit,...selectedRecord};
 }
 const ids=list(unit?.runIds),declaredForDurable=list(scheme.operatorGraph?.nodes),runs=ids.map(id=>list(displayRuns||data.algorithmRuns).find(r=>r.runId===id&&r.sourceBinding?.schemeFingerprint===basis)).filter(Boolean);
 // Detailed algorithm records may be evicted while the durable workpiece record
 // still proves a completed PRODUCT exit. Preserve the node's execution state
 // from that immutable run order instead of repainting a real result as UNKNOWN.
 const durableExecutionStatus=typeof unit?.execution==='string'?unit.execution:unit?.execution?.status;const durableCompleted=durableExecutionStatus==='COMPLETED'&&typeof unit?.finalExit==='string'&&unit.finalExit.startsWith('PRODUCT:');
 if(durableCompleted){const known=new Set(runs.map(run=>run.schemeNodeId));for(const [index,node] of declaredForDurable.entries()){if(known.has(node.id)||node.disabled===true||!ids[index])continue;runs.push({runId:ids[index],schemeNodeId:node.id,status:'SUCCEEDED',execution:{status:'COMPLETED'},result:{valid:true},durableSummary:true,durationMs:null});}}
 if(runId&&!ids.includes(runId))return unavailable('HISTORICAL_EXECUTION','这笔运算不属于目前方案已记录的单件，保留历史实算。');
 const nodeTiming=(nodeId,run,observed)=>{
  const own=recordedDuration(run?.durationMs??observed?.execution?.durationMs);
  const prior=liveCurrent&&display&&display.record.unitId!==unit.unitId&&(!observed||['PENDING','DECLARED','RUNNING','VALID'].includes(observed.status))?display.runs.find(r=>r.schemeNodeId===nodeId):null;
  const previous=own===null?recordedDuration(prior?.durationMs):null;
  return {durationMs:own??previous,timingPrevious:previous!==null,timingUnitId:previous!==null?display.record.unitId:unit?.unitId||null,backend:run?.backend||run?.executionBackend||prior?.backend||null};
 };
 const declared=list(scheme.operatorGraph?.nodes),edges=list(scheme.operatorGraph?.edges),isNodeDisabled=n=>{let cur=n;const seen=new Set();while(cur&&!seen.has(cur.id)){if(cur.disabled===true)return true;seen.add(cur.id);cur=cur.parentId?declared.find(p=>p.id===cur.parentId):null;}return false;},purposeStates=aggregatePurposeStates(declared,list(unit?.nodeStates).map(s=>({...s}))),nodes=declared.map(n=>{const disabled=isNodeDisabled(n),run=disabled?null:runs.find(r=>r.schemeNodeId===n.id),observed=purposeStates.get(n.id),runSemantic=run?(run.execution?.status==='FAULT'||run.status!=='SUCCEEDED'?'FAULT':run.result?.valid===false?'NOT_FOUND':'VALID'):null,semantic=disabled?'DISABLED':runSemantic||observed?.purposeStatus||observed?.status||(run?'VALID':'DECLARED'),status=disabled?'DISABLED':semantic==='VALID'?'SUCCEEDED':semantic==='PENDING'?'DECLARED':semantic==='SKIPPED'&&observed?.reason==='BRANCH_NOT_SELECTED'?'BRANCH_NOT_SELECTED':semantic==='SKIPPED'&&observed?.reason==='NODE_DISABLED'?'DISABLED':semantic;return {id:'scheme::'+n.id,title:scheme.presentation?.nodeTitles?.[n.id]||n.title||n.id,kind:'procedure',parentId:n.parentId?'scheme::'+n.parentId:null,runId:run?.runId||null,disabled,status,reason:disabled?'测试时已屏蔽此节点（变灰不执行）':observed?.purposeReason||observed?.reason||run?.result?.code||null,executionState:semantic,...(disabled?{durationMs:null,timingPrevious:false,timingUnitId:null,backend:null}:nodeTiming(n.id,run,observed)),durationScope:declared.some(child=>child.parentId===n.id)?'own-program':'program',artifactMode:run?.artifactMode||run?.timing?.native?.artifactMode||null,judgement:null,definition:true,executed:!!run,actualNodeId:run?run.runId+'::run':null,evidenceAudit:run?.evidenceAudit||null,legacy:!!run&&!run.procedureTrace?.nodes?.length,schemeNodeId:n.id,executionScope:n.executionScope||null,forEach:n.forEach||null,justification:n.justification,documentation:n.documentation,parameters:n.parameters||{},artifacts:hydrateArtifacts(project,unit?.unitId,run),outputs:run?.result||{},code:n.code||'',scope:disabled?'测试时已屏蔽此节点（变灰不执行）':run?'本件真实节点实算':observed?'本件未执行：'+(observed.reason||semantic):'已宣告，未执行；仅方案定义／依据提案'};});
 const declaredEdges=edges.map((e,i)=>({...e,id:e.id||'declared-'+i,from:'scheme::'+e.from,to:'scheme::'+e.to,kind:'dependency',controlOnly:declared.find(n=>n.id===e.to)?.when?.nodeId===e.from&&!Object.values(declared.find(n=>n.id===e.to)?.inputs||{}).some(v=>v.nodeId===e.from),label:declared.find(n=>n.id===e.to)?.when?.nodeId===e.from?'当 '+declared.find(n=>n.id===e.to).when.status:Object.entries(declared.find(n=>n.id===e.to)?.inputs||{}).filter(([,v])=>v.nodeId===e.from).map(([slot,v])=>slot+' ← '+v.artifactId).join('、')||'前提',provenance:'declared-scheme-edge',executed:runs.some(r=>r.schemeNodeId===e.to&&Object.values(r.upstreamBindings||{}).some(b=>b.nodeId===e.from&&runs.some(parent=>parent.schemeNodeId===e.from&&parent.runId===b.runId)))}));
 const complete=addWorkpieceBoundaries({data,scheme,unit,runs,nodes,edges:declaredEdges});
 return {available:true,key:'workpiece-scheme:'+basis,unitId:unit?.unitId||null,executionId:execution?.id||null,live:!!liveCurrent,runIds:runs.map(r=>r.runId),flow:{schema:'agentcv-program-flow-1',unitId:unit?.unitId||null,executionId:execution?.id||null,live:!!liveCurrent,...complete,diagnostics:[],scope:'完整方案定义；节点状态仅覆盖选定工件，未走分支仍保留定义。'}};
}
export function buildCurrentSchemeFlow(project,{runId}={}){
 const data=project.data||project,scheme=data.purposeScheme;if(scheme?.execution?.unit==='workpiece')return workpieceFlow(project,runId);const acceptance=data.purposeAcceptance,ids=list(acceptance?.runIds);
 if(!scheme||!acceptance||!ids.length)return unavailable('NO_SCHEME_EXECUTION','尚无目前方案的完整执行记录。');
 if(runId&&!ids.includes(runId))return unavailable('HISTORICAL_EXECUTION','目前选取的是其他历史运算，保留单次运算视图。');
 const basis=schemeFingerprint(scheme);
 if(acceptance.status==='STALE'||acceptance.schemeFingerprint!==basis)return unavailable('STALE_SCHEME_EXECUTION','方案已改变；不将旧运算与目前方案连线混合。');
 if(new Set(ids).size!==ids.length)return unavailable('INVALID_SCHEME_RUN_IDS','目前方案的执行识别重复，无法组合。');
 const runs=ids.map(id=>list(data.algorithmRuns).find(run=>run.runId===id));
 if(runs.some(run=>!run))return unavailable('MISSING_SCHEME_EXECUTION','目前方案引用的真实运算记录缺失。');
 if(runs.some(run=>!currentRun(project,data,run,basis)))return unavailable('STALE_SCHEME_INPUT','目前方案运算的图像或来源已失效，保留单次历史记录供检查。');
 const declared=list(scheme.operatorGraph?.nodes),nodeRuns=new Map();
 for(const run of runs){if(!declared.some(node=>node.id===run.schemeNodeId)||nodeRuns.has(run.schemeNodeId))return unavailable('INVALID_SCHEME_NODE_RUN','方案节点与当次运算识别不唯一。');nodeRuns.set(run.schemeNodeId,run);}
 const flow=buildProgramFlow(runs),diagnose=(code,message,extra={})=>flow.diagnostics.push({code,message,...extra});
 for(const node of declared)if(!nodeRuns.has(node.id))diagnose('SCHEME_NODE_NOT_EXECUTED','此方案节点未执行，不制造结果节点。',{schemeNodeId:node.id});
 for(const edge of list(scheme.operatorGraph?.edges)){
  const parent=nodeRuns.get(edge.from),child=nodeRuns.get(edge.to),childNode=declared.find(node=>node.id===edge.to);if(!parent||!child)continue;
  let verified=0;
  for(const [slot,input]of Object.entries(childNode?.inputs||{})){
   if(input?.nodeId!==edge.from)continue;
   const binding=child.upstreamBindings?.[slot],artifact=list(parent.artifacts).find(artifact=>artifact.id===input.artifactId);
   if(!binding||binding.nodeId!==parent.schemeNodeId||binding.runId!==parent.runId||binding.artifactId!==input.artifactId||!artifact){diagnose('SCHEME_UPSTREAM_MISMATCH','跨节点前提与实际转交记录不一致，未画成已发生的连线。',{fromNodeId:edge.from,toNodeId:edge.to,inputSlot:slot});continue;}
   const producer=artifact.traceNodeId&&programFlowNode(flow,key(parent.runId,artifact.traceNodeId)),parentProcedures=flow.nodes.filter(node=>node.runId===parent.runId&&node.kind==='procedure'&&node.parentId===key(parent.runId,'run')&&Object.hasOwn(node.declaredOutputs||{},artifact.id));
   const from=producer?.id||(parentProcedures.length===1?parentProcedures[0].id:key(parent.runId,'run'));
   const consumers=flow.nodes.filter(node=>node.runId===child.runId&&node.kind==='procedure'&&node.parentId===key(child.runId,'run')&&(node.inputs?.[slot]===parent.runId||node.inputs?.[slot]?.runId===parent.runId));
   const to=consumers.length===1?consumers[0].id:key(child.runId,'run');
   flow.edges.push({id:`scheme-input:${child.runId}:${slot}`,from,to,kind:'dependency',provenance:'verified-scheme-upstream',schemeFrom:edge.from,schemeTo:edge.to,fromRunId:parent.runId,toRunId:child.runId,inputSlot:slot,artifactId:artifact.id});verified++;
  }
  if(!verified)diagnose('SCHEME_EDGE_UNVERIFIED','方案已宣告此依赖，但没有足够的实际上游转交记录，不推测已执行连线。',{fromNodeId:edge.from,toNodeId:edge.to});
 }
 Object.assign(flow,{scope:'current-scheme-executions',schemeFingerprint:basis,schemeRunIds:[...ids]});
 return {available:true,flow,key:'scheme:'+basis+':'+ids.join(':'),runIds:[...ids]};
}
