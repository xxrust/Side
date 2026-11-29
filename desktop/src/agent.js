import {releaseToolNames,executeReleaseTool} from './agent-release-tools.js';
import {experienceToolNames,executeExperienceTool} from './agent-experience-tools.js';
import {understandingToolNames,executeUnderstandingTool} from './agent-understanding-tools.js';
import {understandingState} from './project-understanding.js';
import {setNodeDocumentation} from './node-documentation.js';
import {isWorkpiecePlan} from './workpiece-plan.js';
import {readAgentAlgorithmRun,readAgentInspectionImage} from './agent-run-reader.js';
import {agentPromptContext} from './agent-prompt-context.js';
import {platformFailure} from './platform-feedback.js';
import {parseSchemeProposal} from './scheme-validation.js';
import {programFlowAgentReference} from './program-flow-inquiry.js';
import {workpieceToolNames,executeWorkpieceTool} from './agent-workpiece-tools.js';
import {savedThreadTurns,branchThreadMessages} from './agent-thread-context.js';
import {canvasProjectAgentContext,readReferenceText} from './canvas-agent-context.js';
import {captureAgentInputs,captureBoardIntent,assertAgentInputs,refreshAgentBaseline} from './agent-change-impact.js';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {algorithmContext,algorithmRunSummaries,runAlgorithm,compactAlgorithmRun} from './algorithm-workspace.js';
import {agentActivityLabel} from './agent-activity-view.js';
import {toolPolicy} from './agent-tool-policy.js';
import {normalizeAgentRole,isToolAllowedForRole,roleDescriptor} from './agent-roles.js';
export {agentTools,systemPrompt} from './agent-contract.js';
const errorText=e=>e.category==='usage_limit'?'模型使用额度已耗尽。请切换有额度的模型／服务商，或等待额度恢复；重新登录通常不能恢复额度。':e.category==='authentication'?'模型认证失效或尚未登录，请打开「帐户」登录。':e.category==='network'?'模型网络连线失败，可保留输入并重试。':e.error||'Agent 操作失败';
const visualTools=new Set(['get_visual_context','get_visual_image','show_visual_image','annotate_visual_board']);
// Pixels travel only as image parts, never inside project context or saved chat JSON.
const metadata=value=>value==null?value:JSON.parse(JSON.stringify(value,(key,v)=>key==='_visualImages'||/^(?:dataURL|dataUrl|base64)$/.test(key)||typeof v==='string'&&/^data:image\//i.test(v)||key==='data'&&typeof v==='string'&&/^[A-Za-z0-9+/=\s]+$/.test(v)?undefined:v));
const compactMeta=(value,depth=0)=>{if(depth>5)return '[metadata omitted]';if(Array.isArray(value))return value.slice(0,16).map(v=>compactMeta(v,depth+1));if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k,v])=>!['_visualImages','dataURL','dataUrl','base64'].includes(k)&&!(typeof v==='string'&&(/^data:image\//i.test(v)||k==='data'&&/^[A-Za-z0-9+/=\s]+$/.test(v)))).slice(0,32).map(([k,v])=>[k,compactMeta(v,depth+1)]));return typeof value==='string'?value.slice(0,600):value};
function compactGeometryTool(tool,budget){
 const result=tool.result,candidates=result?.candidates||[],selected=candidates.find(candidate=>candidate.id===tool.selectedCandidateId),space=tool.inputBinding?.coordinateSpace||'asset-pixels';
 const candidateSummary=candidate=>{const chosen=candidate.id===tool.selectedCandidateId,points=candidate.points||[],count=chosen?Math.min(16,points.length,budget.remainingPoints):0;budget.remainingPoints-=count;return {id:candidate.id,status:candidate.status,accepted:candidate.accepted,geometry:chosen?metadata(candidate.geometry):compactMeta(candidate.geometry),quality:chosen?metadata(candidate.quality):compactMeta(candidate.quality),...(chosen?{gates:metadata(candidate.gates)}:{gateSummary:{count:candidate.gates?.length||candidate.gateSummary?.count||0,allPassed:candidate.gates?candidate.gates.every(gate=>gate.status==='PASS'):candidate.gateSummary?.allPassed}}),pointCount:candidate.pointCount??points.length,pointsSampled:!!candidate.pointsSampled||count<points.length,points:Array.from({length:count},(_,i)=>{const p=points[Math.round(i*(points.length-1)/Math.max(1,count-1))];return {x:p.x,y:p.y}})}};
 const summaryCandidates=candidates.slice(0,16).map(candidateSummary),selectedCandidate=selected?summaryCandidates.find(candidate=>candidate.id===selected.id)||null:null,evidence=result?.evidence||{};
 return {id:tool.id,kind:tool.kind,roi:compactMeta(tool.roi),parameters:compactMeta(tool.parameters),sourceAssetId:tool.sourceAssetId,sourcePixelVersion:tool.sourcePixelVersion,inputBinding:compactMeta(tool.inputBinding),revision:tool.revision,author:tool.author,note:tool.note,selectedCandidateId:tool.selectedCandidateId,selection:compactMeta(tool.selection),humanIntent:tool.selection?.actor==='human',selectedCandidate,result:result?{kind:result.kind,status:result.status,algorithmVersion:result.algorithmVersion,coordinateSystem:compactMeta(result.coordinateSystem),parameters:compactMeta(result.parameters),parameterOrigins:metadata(result.parameterOrigins),candidateCount:result.candidateCount??candidates.length,candidates:summaryCandidates,evidence:compactMeta(Object.fromEntries(['effectiveROI','inputRepresentation','edgePointCount','rejectedPointCount','hypothesisCount','hypothesesEvaluated','searchTruncated','emptyReason','parameterSelection'].filter(key=>evidence[key]!==undefined).map(key=>[key,evidence[key]]))),limitations:compactMeta(result.limitations),inputBinding:compactMeta(result.inputBinding)}:null,coordinateSpace:space,scope:space==='render-pixels'?'渲染图像 px；不得冒充相机原像素或物理量测。':'引用资产的 px；未自动转为相机或物理尺寸。',intent:'工程师圈定搜寻 ROI 并点选合格候选是在表达意图；这不是正式 CV 方案、品质判定或人工验收答案。'};
}
/** Prompt/tool summaries are bounded; saved chat retains the complete frozen geometry. */
export function compactVisualSnapshot(snapshot,{includePoints=true,annotationLimit=8,annotationBudget=64,pointBudget=512}={}){
 if(!snapshot||!Array.isArray(snapshot.items))return compactMeta(snapshot);
 let remainingAnnotations=annotationBudget,remainingPoints=pointBudget;const geometryBudget={remainingPoints:256};
 const items=snapshot.items.slice(0,32).map(item=>{
  const annotations=(item.annotations||[]),shown=annotations.slice(0,Math.min(annotationLimit,remainingAnnotations));remainingAnnotations-=shown.length;
  return {id:item.id,type:item.type,assetId:item.assetId,x:item.x,y:item.y,width:item.width,height:item.height,author:item.author,revision:item.revision,asset:compactMeta(item.asset),geometryTools:(item.geometryTools||[]).slice(0,24).map(tool=>compactGeometryTool(tool,geometryBudget)),geometryToolCount:item.geometryToolCount??item.geometryTools?.length??0,annotationCount:item.annotationCount??annotations.length,annotationsTruncated:!!item.annotationsTruncated||shown.length<annotations.length,annotations:shown.map(annotation=>{
   const points=annotation.points||[],count=includePoints?Math.min(16,points.length,remainingPoints):0;remainingPoints-=count;
   const sampled=Array.from({length:count},(_,i)=>{const p=points[Math.round(i*(points.length-1)/Math.max(1,count-1))];return {x:p.x,y:p.y}});
   return {id:annotation.id,type:annotation.type,text:typeof annotation.text==='string'?annotation.text.slice(0,600):'',color:annotation.color,strokeWidth:annotation.strokeWidth,author:annotation.author,revision:annotation.revision,pointCount:annotation.pointCount??points.length,pointsSampled:!!annotation.pointsSampled||count<points.length,points:sampled};
  })};
 });
 return {measurements:metadata(snapshot.measurements||[]),measurementResults:metadata(snapshot.measurementResults||[]),...(snapshot.artifactGroups?{artifactGroups:metadata(snapshot.artifactGroups)}:{}),...(snapshot.imageLabelBubbles?{imageLabelBubbles:metadata(snapshot.imageLabelBubbles)}:{}),...(snapshot.projectSpaces?{projectSpaces:metadata(snapshot.projectSpaces),projectReferenceRecords:metadata(snapshot.projectReferenceRecords||[]),projectProfiles:metadata(snapshot.projectProfiles||[])}:{}),structuredSelection:metadata(snapshot.structuredSelection||null),structuredLayers:compactMeta(snapshot.structuredLayers||[]),selection:compactMeta(snapshot.selection||null),relations:compactMeta(snapshot.relations||[]),schema:snapshot.schema,id:snapshot.id,title:snapshot.title,revision:snapshot.revision,author:snapshot.author,createdAt:snapshot.createdAt,capturedAt:snapshot.capturedAt,coordinateSystem:snapshot.coordinateSystem,itemCount:snapshot.items.length,itemsTruncated:items.length<snapshot.items.length,items,geometrySummary:true,scope:snapshot.scope,geometry:'标注摘要；每条最多16个抽样点且全板有总量限制，并非完整向量或实算测点。请用 get_visual_image 检视完整标注图；本轮未提供完整向量分页工具。'};
}
const compactReference=reference=>reference?.kind==='program_flow'?programFlowAgentReference(reference):reference?.kind==='visual_inquiry'?{...compactMeta(Object.fromEntries(Object.entries(reference).filter(([key])=>key!=='snapshot'))),...(reference.snapshot?{snapshot:compactVisualSnapshot(reference.snapshot,{includePoints:false,annotationLimit:4,annotationBudget:16})}:{})}:reference;
function imagePart(input){const value=typeof input==='string'?{dataURL:input}:input;if(!value||typeof value!=='object')throw Error('图片内容无效，请保留草稿并重新加入图片');const url=value.dataURL||value.dataUrl;let data=value.data,mimeType=value.mimeType;if(url){const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(url);if(!match)throw Error('只接受本地 PNG、JPEG 或 WebP 图像内容');[,mimeType,data]=match}if(!['image/png','image/jpeg','image/webp'].includes(mimeType)||typeof data!=='string')throw Error('图片缺少可用的像素内容或 MIME 型别');data=data.replace(/\s/g,'');if(!data||data.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(data)||data.length>44_739_244)throw Error('图片编码无效或超过 32 MiB，请保留草稿并缩小图片');let signature;try{signature=atob(data.slice(0,32))}catch{throw Error('图片 Base64 编码无效')}if(mimeType==='image/png'&&!signature.startsWith('\x89PNG\r\n\x1a\n')||mimeType==='image/jpeg'&&!signature.startsWith('\xff\xd8\xff')||mimeType==='image/webp'&&!(signature.startsWith('RIFF')&&signature.slice(8,12)==='WEBP'))throw Error('图片内容与宣告格式不符');return {type:'image',data,mimeType}}
export class Agent{
 constructor(project,ui){this.p=project;this.ui=ui;this.connected=false;this.busy=false;this.model='';this.provider='';this.models=[];this.instance=null;this.turn=null;this.pendingModel=new Map();this.starting=false;this.queue=[];this.sendGeneration=0;this.preparing=false;this.runtime=null;this.profileData=null;this.turnResourceReads=[];this.turnTrace=[];this.sessionNamespace=crypto.randomUUID();this.mainThreadId='main';this.activeRole=null;this.turnRole='all';this.turnConversation=null;this.lastRuntimeSession=null;this.lastTurnError=null;this.activeToolActivities=new Map();this.hostPermissionRequests=new Map();this.hostPermissionRequest=null;this.hostPermissionTimeoutMs=300000}
 setRole(role){const next=role===null?'all':normalizeAgentRole(role);this.activeRole=next==='all'?null:next;this.ui.update?.();return this.activeRole}
 role(){return this.activeRole||'all'}
 context(){const context=this.p.context(null,this.ui.page(),this.ui.selection?.()),reference=this.busy?this.turnReference:this.ui.reference?.(),visual=this.ui.visualContext?.();return metadata({...context,understanding:{revision:understandingState(this.p).revision,confirmed:!!understandingState(this.p).current,pending:!!understandingState(this.p).pending,read:'get_project_understanding',observations:'get_understanding_observations'},acceptanceWorkflow:{read:'get_project_acceptance',propose:'propose_project_acceptance',run:'run_acceptance_baseline',compare:'compare_acceptance_runs',policy:'先读缺项；能用草案、UNKNOWN 或未标定状态表达时直接保存并继续；只有不可推导且必须由人指定的验收规格才询问。人工确认与固定答案不可由Agent代签；修正后回归同一开发基准'},consultationWorkflow:{read:'get_canvas_consultations',apply:'apply_canvas_consultation',policy:'读取人类回答后更新对应真实规格并核对采用回执；回答保存不是已解决，结构检查不是算法验收'},canvasProject:canvasProjectAgentContext(this.p,this.visualBoardId()||visual?.board?.id),programmableAlgorithms:{capabilities:'get_purpose_scheme_capabilities',context:'get_algorithm_context',execute:'run_algorithm',dependencies:'install_algorithm_packages',algorithmAllowlist:null,runs:algorithmRunSummaries(this.p)},...(visual?{visual:{...visual,...(visual.board?{board:compactVisualSnapshot(visual.board)}:{})}}:{}),...(reference?{reference:compactReference(reference),referenceMatchesCurrentImage:['chat_sheet','program_flow','canvas_consultation','canvas_classification','project_acceptance','geometry_tuning'].includes(reference.kind)?null:!reference.context||reference.context.imageId===this.p.image?.id&&reference.context.inputSha256===this.p.image?.sha256}:{})})}
 async profile(){this.profileData=await invoke('get_agent_profile');return this.profileData}
 async saveProfile(config){if(this.busy||this.preparing||this.connecting||this.profileUpdating)throw Error('请等候目前 Agent 操作完成');this.profileUpdating=true;this.ui.update();try{this.profileData=await invoke('save_agent_profile',{config});return this.profileData}finally{this.profileUpdating=false;this.ui.update()}}
 runtimeMetadata(){return {turn:this.turn,manifestHash:this.runtime?.manifestHash||null,adapter:this.runtime?.activeAdapter||{id:'pi',name:'Agent'},model:{provider:this.provider||null,id:this.model||null},cost:{status:'UNAVAILABLE',reason:'adapter did not expose token/cost accounting'},resourceReads:metadata(this.turnResourceReads||[]),toolTrace:metadata(this.turnTrace||[]),...(this.turnConversation?{conversation:metadata(this.turnConversation)}:{}),...(this.lastRuntimeSession?.threadId===this.turnConversation?.threadId?{session:metadata(this.lastRuntimeSession)}:{})}}
 syncTurnRuntime(){if(!this.turn)return;for(const message of this.p.data.chat)if(message.agentRuntime?.turn===this.turn)message.agentRuntime={...message.agentRuntime,...this.runtimeMetadata()};this.p.dirty=true}
 wire(command){return invoke('pi_send',{command})}
 async connect(){if(this.busy||this.preparing||this.profileUpdating)throw Error('请先停止或等候目前 Agent 操作');if(this.connecting)return this.connecting;this.connected=false;this.ui.activity('正在连接 Agent…');this.ui.update();if(!this.unlisten)this.unlisten=await listen('pi-event',({payload})=>{if(this.starting){this.queue.push(payload);return}if(payload.instance!==this.instance)return;this.event(payload.event).catch(e=>this.record('system',e.message))});this.starting=true;this.queue=[];
 this.connecting=new Promise((resolve,reject)=>{this.readyResolve=resolve;this.readyReject=reject;this.readyTimer=setTimeout(()=>{this.readyResolve=null;this.readyReject=null;this.connected=false;reject(Error('Agent 启动逾时，请重新连接'))},30000)});this.ui.update();
 try{await Promise.all([this.connecting,invoke('pi_start').then(async instance=>{this.instance=instance;this.starting=false;for(const payload of this.queue.splice(0))if(payload.instance===instance)await this.event(payload.event)})])}catch(e){clearTimeout(this.readyTimer);this.readyReject?.(e);this.readyResolve=null;this.readyReject=null;this.starting=false;this.ui.activity('Agent 未连接，可从设置重新连接');throw e}finally{this.connecting=null;this.ui.update()}}
 stamp(){const ref=this.turnReference?.snapshot;return captureAgentInputs(this.p,{boardId:this.visualBoardId(),itemIds:ref?.items?.map(i=>i.id)})}
 record(role,text,extra={}){const activeRole=this.turn&&this.turnRole&&this.turnRole!=='all'?this.turnRole:this.activeRole;const message={role,text,at:new Date().toISOString(),...(activeRole?{agentRole:activeRole}:{}),...(this.turn&&this.turnConversation?{canvasThreadId:this.turnConversation.threadId,canvasTurnId:this.turnConversation.turnId}:{}),...(['user','assistant'].includes(role)&&this.turn?{agentRuntime:this.runtimeMetadata()}:{}),...metadata(extra)};this.p.data.chat.push(message);this.p.dirty=true;this.ui.update();return message}
 activityIntent(tool){return `正在${agentActivityLabel(tool)}，核对本回合的实际来源与结果。`}
 beginToolActivity(tool,id,args){const startedAt=new Date().toISOString();const message=this.record('system','',{agentActivity:{schema:'agentcv-agent-activity-1',tool,toolCallId:id,status:'running',intent:this.activityIntent(tool),args:compactMeta(args||{}),startedAt}});this.turnTrace.push({tool,toolCallId:id,risk:toolPolicy(tool,args||{}).risk,status:'running',startedAt});this.syncTurnRuntime();this.activeToolActivities.set(id,{message,startedAt:performance.now()});return message}
 finishToolActivity(id,{status='done',result,error,next}={}){const active=this.activeToolActivities.get(id);if(!active)return;const elapsedMs=performance.now()-active.startedAt;const finishedAt=new Date().toISOString();active.message.agentActivity={...active.message.agentActivity,status,elapsedMs,...(result!==undefined?{result:compactMeta(result)}:{}),...(error?{result:compactMeta(error)}:{}),...(next?{next}:{}),finishedAt};const trace=this.turnTrace.find(entry=>entry.toolCallId===id);if(trace)Object.assign(trace,{status,elapsedMs,finishedAt,...(error?{error:String(error)}:{})});this.activeToolActivities.delete(id);this.syncTurnRuntime();this.p.dirty=true;this.ui.update()}
 discardToolActivity(id){const active=this.activeToolActivities.get(id);if(!active)return;const index=this.p.data.chat.indexOf(active.message);if(index>=0)this.p.data.chat.splice(index,1);this.activeToolActivities.delete(id);this.p.dirty=true;this.ui.update()}
 requireVision(){const model=this.models.find(m=>m.id===this.model&&m.provider===this.provider);if(!Array.isArray(model?.input))throw Error('目前模型未声明图像输入能力，不能传送或读取图片。草稿已保留；请重新整理模型清单并选择支持图像的模型。');if(!model.input.includes('image'))throw Error('目前模型只支持文字，不能传送或读取图片。草稿已保留；请切换支持图像的模型。')}
 async visualTool(name,args){if(name==='get_visual_image'&&args.reference_json){this.requireVision();const result=await readAgentInspectionImage(this,args);return {...metadata(result),_visualImages:result._visualImages.map(imagePart)};}if(typeof this.ui.visualAction!=='function')throw Error('此工作台尚未提供视觉问询工具');if(name==='get_visual_image')this.requireVision();const epoch=this.p.epoch,turn=this.turn,guard={epoch,turn,isCurrent:()=>this.p.epoch===epoch&&this.turn===turn};const result=await this.ui.visualAction(name,{...args,...(!args.board_id&&this.visualBoardId()&&['get_geometry_tools','tune_geometry_tool','get_canvas_image_mode','set_canvas_image_mode','get_visual_context','show_visual_image','add_visual_image','annotate_visual_board','connect_visual_images','get_canvas_artifact_groups','group_canvas_artifacts','set_canvas_artifact_group','add_canvas_image_label'].includes(name)?{board_id:this.visualBoardId()}:{}),...(['group_canvas_artifacts','add_canvas_image_label','publish_visual_results'].includes(name)&&this.turnConversation?{thread_id:this.turnConversation.threadId,turn_id:this.turnConversation.turnId}:{}),actor:'agent',tuning_thread_id:this.turnReference?.kind==='geometry_tuning'?this.turnConversation?.threadId:undefined},guard);if(!guard.isCurrent())throw Error('对话已停止或项目已变更，视觉操作结果未采用');const summary=result?.snapshot?{...result,snapshot:compactVisualSnapshot(result.snapshot)}:result;if(name==='get_visual_image'){if(!Array.isArray(result?._visualImages)||!result._visualImages.length)throw Error('工具未提供真实图像像素，不能声称已看见图片');return {...metadata(summary),_visualImages:result._visualImages.map(imagePart)}}if(name==='show_visual_image'){if(!Array.isArray(result?.attachments)||!result.attachments.length)throw Error('图片引用未完成，没有可显示的实际图片');this.activeMessage=null;this.record('assistant',result.text||args.caption||'请看这张图。',{attachments:result.attachments,...(result.snapshot?{visualSnapshot:result.snapshot}:{})})}return metadata(summary)}
 // A visual question owns its live board for the complete turn. Computation may
 // update project data, but displaying its output must not replace that canvas.
 visualBoardId(){return this.turn?(this.turnVisualBoardId||(['program_flow','canvas_consultation','canvas_classification','geometry_tuning','project_acceptance'].includes(this.turnReference?.kind)?this.turnReference.boardId:null)||(this.turnReference?.kind==='visual_inquiry'?this.turnReference.snapshot?.id:null)||null):null}
 async publishVisualResults(args){const boardId=args.board_id||this.visualBoardId();if(!boardId)throw Error('目前回合没有来源画板');return this.visualTool('publish_visual_results',{...args,board_id:boardId})}
 async publishVisualRun(args){return {status:'SAVED_NOT_PUBLISHED',run_id:args.run_id||null,pipeline_run_id:args.pipeline_run_id||null,scope:'实算结果已保存；不自动新增画板图片。先读产物摘要，需要展示时才用 show_algorithm_run 指定 artifact_id。'};}
 async setModel(provider,modelId){if(this.busy||this.preparing||this.profileUpdating||this.connecting)throw Error('请先停止目前对话');const id=crypto.randomUUID();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pendingModel.delete(id);reject(Error('切换模型逾时'))},15000);this.pendingModel.set(id,{resolve:()=>{clearTimeout(timer);resolve()},reject:e=>{clearTimeout(timer);reject(e)}});this.wire({type:'set_model',provider,modelId,id}).catch(e=>{clearTimeout(timer);this.pendingModel.delete(id);reject(e)})})}
 turnError(code,message){if(this.turn)this.lastTurnError={turnId:this.turnConversation?.turnId||null,threadId:this.turnConversation?.threadId||null,runtimeTurnId:this.turn,code,message};}
 autoAdoptScheme(){return this.ui?.autoAdoptScheme?.()===true}
 hostPermissionSnapshot(){return [...this.hostPermissionRequests.values()].map(({id,turn,epoch,tool,reason,createdAt})=>({id,turn,epoch,tool,reason,createdAt}))}
 syncHostPermissionRequest(){this.hostPermissionRequest=this.hostPermissionRequests.values().next().value||null;this.ui.update?.()}
 requestHostPermission({id,turn,epoch,tool,reason}){return new Promise(resolve=>{const request={id,turn,epoch,tool,reason,resolve,createdAt:new Date().toISOString(),timer:null};request.timer=setTimeout(()=>this.resolveHostPermission(id,false,'timeout'),this.hostPermissionTimeoutMs);this.hostPermissionRequests.set(id,request);this.wire({type:'tool_permission_state',id,state:'waiting'}).catch(()=>{});this.syncHostPermissionRequest()})}
 resolveHostPermission(id,allowed,reason='human'){const request=this.hostPermissionRequests.get(id);if(!request)return false;this.hostPermissionRequests.delete(id);if(request.timer)clearTimeout(request.timer);const current=this.turn===request.turn&&this.p.epoch===request.epoch;Promise.resolve().then(()=>this.wire({type:'tool_permission_state',id,state:'resolved'})).catch(()=>{}).finally(()=>request.resolve({approved:Boolean(allowed)&&current,reason}));this.syncHostPermissionRequest();return true}
 clearHostPermissions(){for(const id of [...this.hostPermissionRequests.keys()])this.resolveHostPermission(id,false,'lifecycle');}
 stop(){this.ui.cancelExecution?.();const turn=this.turn;if(turn)this.turnError('CANCELLED','用户已停止本轮对话');this.sendGeneration++;this.preparing=false;this.clearHostPermissions();this.turn=null;this.busy=false;this.turnReference=null;this.turnVisualBoardId=null;this.activeMessage=null;this.permissionRequest=null;if(turn&&this.connected)this.wire({type:'abort'}).catch(()=>{});this.syncTurnRuntime();this.ui.activity('');this.ui.update()}
 reset(){this.sentVisualKeys?.clear();this.stop();this.activeToolActivities.clear();this.mainThreadId=crypto.randomUUID();this.p.data.agentConversationId=this.mainThreadId;this.p.dirty=true;this.lastRuntimeSession=null;if(this.connected)this.wire({type:'reset',id:crypto.randomUUID()}).catch(e=>this.record('system',e.message))}
 async command(text) {
  const command = text.trim().split(/\s+/)[0].toLowerCase();
  const argument = text.trim().slice(command.length).trim();
  if (!command.startsWith('/')) return false;
  if (command === '/goal' && this.busy && ['pause','clear'].includes(argument)) {
   await this.wire({type:'goal_control',action:argument});
   return true;
  }
  if (command === '/goal' && !argument) {
   this.record('system','/goal <目标> 建立持续目标；/goal pause 暂停；/goal resume 恢复；/goal clear 清除。');
   return true;
  }
  if (command === '/allow' || command === '/deny') {
   const requestId=argument||this.hostPermissionRequests.keys().next().value;
   if(requestId&&this.resolveHostPermission(requestId,command === '/allow')){this.record('system',command === '/allow' ? '已批准本次 AgentCV 高风险操作。' : '已拒绝本次 AgentCV 高风险操作。');return true;}
   if (this.permissionRequest) {
    await this.wire({type:'permission_response',id:this.permissionRequest,result:{allow:command === '/allow'}});
    this.permissionRequest = null;
    this.ui.update();
   }
   return true;
  }
  if (command === '/help') {
   const discovered = (this.availableCommands || []).map(value => '/' + value.name).join('、');
   this.record('system','/harness [agy|codex|pi] 切换 Agent 执行器（Harness）；/model 选择模型，或 /model <模型 ID>；/goal <目标> 持续推进；/goal pause|resume|clear 管理目标；/new 重开对话；/stop 停止；/login、/logout 管理帐户。'+(discovered ? '执行器提供 '+discovered : ''));
   return true;
  }
  if (command === '/harness' || command === '/adapter') {
   if (!argument) {
    const currentId = this.runtime?.activeAdapter?.id || this.profileData?.config?.adapter || 'unknown';
    const available = (this.profileData?.adapters || [{id:'agy',name:'Antigravity CLI (agy · ACP)'},{id:'codex',name:'Codex CLI · ACP'},{id:'pi',name:'Pi'}]).map(a=>`${a.id}（${a.name}）`).join('、');
    this.record('system',`当前执行器（Harness）：${currentId}。可切换：${available}。输入 /harness agy、/harness codex 或 /harness pi 切换并重新连接。`);
    return true;
   }
   const target = argument.toLowerCase();
   if (typeof this.ui.switchHarness === 'function') {
    await this.ui.switchHarness(target);
    return true;
   }
   const profile = await this.profile();
   if (!profile.adapters?.some(a=>a.id===target)) throw Error(`未知执行器：${target}；可选：${(profile.adapters||[]).map(a=>a.id).join(' / ')}`);
   await this.saveProfile({...profile.config, adapter: target});
   await this.connect();
   this.record('system',`已切换执行器（Harness）为：${target}。`);
   return true;
  }
  if (command === '/model') {
   if (argument) await this.setModel(this.provider,argument);
   else this.ui.settings();
   return true;
  }
  if (command === '/login' || command === '/logout') {
   const adapterId = this.runtime?.activeAdapter?.id;
   if (adapterId === 'codex') {
    this.record('system',command === '/login' ? 'Codex 使用本机 CLI 帐户，请在终端执行 codex login，完成后重新连接。' : '请在终端执行 codex logout，管理本机 Codex 帐户。');
    return true;
   }
   if (adapterId === 'agy') {
    this.record('system',command === '/login' ? 'Antigravity CLI（agy）使用本机 Google / Gemini 帐户，请在终端执行 agy acp --login，完成后重新连接。' : '请通过本机 agy 帐户设置管理登出。');
    return true;
   }
   if (adapterId && adapterId !== 'pi' && !this.runtime.capabilities?.auth) {
    this.record('system','目前执行器未提供宿主登录入口，请使用该 Agent 的帐户设置。');
    return true;
   }
   await this.ui.auth(command);
   return true;
  }
  if (command === '/new') {
   this.reset();
   this.record('system','Agent 对话已重开；工件知识与项目记录仍保留。');
   return true;
  }
  if (command === '/stop') { this.stop(); return true; }
  if (['codex','agy'].includes(this.runtime?.activeAdapter?.id) && (command === '/goal' || command === '/fast' || (this.availableCommands || []).some(value => '/' + value.name === command))) return false;
  this.record('system','未知命令，输入 /help 查看可用入口。');
  return true;
 }

 async event(e){
 if(e.type.startsWith('auth_')){this.ui.authEvent?.(e);return}
 if(e.type==='session_reset'){this.sentVisualKeys?.clear();return}
 if(e.type==='session_route'){if(e.turn!==this.turn)return;this.lastRuntimeSession={sessionId:e.sessionId,sessionReused:e.sessionReused===true,restoredSavedText:e.restoredSavedText===true,threadId:this.turnConversation?.threadId,turnId:this.turnConversation?.turnId};for(const message of this.p.data.chat)if(message.agentRuntime?.turn===this.turn)message.agentRuntime.session=metadata(this.lastRuntimeSession);this.ui.update();return}
 if(e.type==='runtime'){this.runtime=e.runtime||null;this.ui.update();return}
 if(e.type==='commands'){this.availableCommands=e.commands||[];this.ui.update();return}
 if(e.type==='config_options'){this.configOptions=e.options||[];this.ui.update();return}
 const adapterLabel=this.runtime?.activeAdapter?.name||this.runtime?.activeAdapter?.id||'Agent';
 if(e.type==='permission_request'){if(e.turn!==this.turn){await this.wire({type:'permission_response',id:e.id,result:{allow:false}});return}this.permissionRequest=e.id;this.record('system',`${adapterLabel} 请求授权：`+(e.toolCall?.title||e.toolCall?.name||'额外操作')+'。请确认后回复 /allow 或 /deny。');return}
 if(e.type==='command_result'){this.record('system',e.text||'');return}
 if(e.type==='acp_update'){this.lastAcpUpdate=e.update;if(e.update?.sessionUpdate==='tool_call_update')this.ui.activity(e.update.title||`${adapterLabel} 正在执行工具…`);return}
 if(e.type==='goal_update'){this.goal=e.goal;this.ui.activity(e.goal?.status==='active'?`${adapterLabel} 正在推进目标…`:'');this.ui.update();return}
 if(e.type==='models'){this.models=e.models||[];this.model=e.model?.id||'';this.provider=e.model?.provider||'';this.ui.update();return}
 if(e.type==='ready'){clearTimeout(this.readyTimer);this.connected=true;this.runtime=e.runtime||null;this.models=e.models||[];this.model=e.model?.id||'';this.provider=e.model?.provider||'';this.readyResolve?.();this.readyResolve=null;this.readyReject=null;this.ui.activity('');this.ui.update();return}
 if(e.type==='fatal'||e.type==='disconnected'){this.turnError(e.type.toUpperCase(),e.error||'Agent 已断线');this.clearHostPermissions();clearTimeout(this.readyTimer);this.connected=false;this.busy=false;this.turn=null;this.readyReject?.(Error(e.error||'Agent 程序已结束'));this.readyResolve=null;this.readyReject=null;this.ui.activity(e.error||'Agent 已断线');this.ui.update();return}
 if(e.type==='model_changed'){this.model=e.model.id;this.provider=e.model.provider;this.pendingModel.get(e.id)?.resolve();this.pendingModel.delete(e.id);this.ui.update();return}
 if(e.type==='error'){this.pendingModel.get(e.id)?.reject(Error(errorText(e)));this.pendingModel.delete(e.id);if(e.id===this.turn){this.turnError(e.category||'MODEL_ERROR',errorText(e));this.clearHostPermissions();this.turn=null;this.busy=false}this.record('system',errorText(e));this.ui.activity('');return}
 if(e.turn!==this.turn||this.turnEpoch!==this.p.epoch){if(e.type==='tool_request')await this.wire({type:'tool_response',id:e.id,result:{error:'对话已停止或项目已变更，操作未执行'}});return}
 if(e.type==='resource_read'){if(!this.turn||!e.path||!e.sha256)return;const read={path:e.path,sha256:e.sha256,packageId:e.packageId,offset:e.offset,totalLines:e.totalLines,truncated:e.truncated===true,...(e.name?{name:e.name}:{}),at:new Date().toISOString()};this.turnResourceReads.push(read);for(const message of this.p.data.chat)if(message.agentRuntime?.turn===this.turn)message.agentRuntime.resourceReads=metadata(this.turnResourceReads);this.p.dirty=true;this.ui.update();return}
 if(e.type==='text_delta'){if(!this.activeMessage){const activeRole=this.turnRole&&this.turnRole!=='all'?this.turnRole:this.activeRole;this.activeMessage={role:'assistant',text:'',at:new Date().toISOString(),...(activeRole?{agentRole:activeRole}:{}),...(this.turnConversation?{canvasThreadId:this.turnConversation.threadId,canvasTurnId:this.turnConversation.turnId}:{}),agentRuntime:this.runtimeMetadata()};this.p.data.chat.push(this.activeMessage)}this.activeMessage.text+=e.delta;this.p.dirty=true;this.ui.update()}
 if(e.type==='agent_error'){this.turnError(e.category||'MODEL_ERROR',errorText(e));this.record('system',errorText(e));}
 if(e.type==='tool_start'){this.activeMessage=null;this.ui.activity('Agent 正在操作目前项目…')}
 if(e.type==='tool_request'){let result;const epoch=this.p.epoch,turn=this.turn;let activityStarted=false;try{const inputCheck=assertAgentInputs(this.expectedStamp,this.stamp(),{tool:e.name,args:e.args||{}});if(!isToolAllowedForRole(this.turnRole,e.name)){const info=roleDescriptor(this.turnRole);throw Object.assign(Error(`目前角色「${info?.label||this.turnRole}」无权限执行「${e.name}」，请切换到对应角色执行。`),{code:'ROLE_TOOL_FORBIDDEN'});}const policy=toolPolicy(e.name,e.args||{});const bypassHumanDecision=policy.humanDecision&&this.autoAdoptScheme();if(policy.requiresHumanApproval&&(!e.autoApprove||(policy.humanDecision&&!bypassHumanDecision))){this.record('system',`Agent 请求执行「${e.name}」：${policy.approvalReason} 请点击批准按钮或回复 /allow（亦可在「Agent 设置」开启自动采用）。`);const decision=await this.requestHostPermission({id:e.id,turn,epoch,tool:e.name,reason:policy.approvalReason});const approved=typeof decision==='object'&&decision!==null?Boolean(decision.approved):Boolean(decision);const decisionReason=typeof decision==='object'&&decision!==null?decision.reason:(approved?'human':'denied');if(!approved){if(decisionReason==='timeout'){const timeoutSeconds=Math.max(1,Math.round(this.hostPermissionTimeoutMs/1000));this.record('system',`等候人类审批已逾时（超过 ${timeoutSeconds} 秒未回应，并非人为拒签）；候选方案已保留供人工采用，亦可于「Agent 设置」开启自动采用后重试。`);throw Object.assign(Error(`等候人工审批逾时（超过 ${timeoutSeconds} 秒未点击「允许这次操作」或输入 /allow，并非人为拒签）`),{code:'HUMAN_APPROVAL_TIMEOUT'});}if(decisionReason==='lifecycle')throw Object.assign(Error('对话已停止或项目已变更，人工审批已取消'),{code:'HUMAN_APPROVAL_CANCELLED'});throw Object.assign(Error('用户拒绝此高风险操作'),{code:'HUMAN_APPROVAL_REQUIRED'});}if(this.turn!==turn||this.p.epoch!==epoch)throw Error('对话已停止或项目已变更，操作未执行');}else if(bypassHumanDecision){this.record('system','已依「允许 Agent 自动采用编译通过的候选方案」设置自动执行方案采用。');}this.beginToolActivity(e.name,e.id,e.args||{});activityStarted=true;result=await this.execute(e.name,e.args||{});if(this.turn!==turn||this.p.epoch!==epoch)throw Error('对话已停止或项目已变更，操作结果未采用');if(inputCheck.ignored.length&&result&&typeof result==='object'&&!Array.isArray(result))result={...result,inputCheck};this.expectedStamp=refreshAgentBaseline(this.expectedStamp,this.stamp(),e.name);this.finishToolActivity(e.id,{status:'done',result,next:'等待 Agent 根据结果继续说明'});}catch(err){result=platformFailure(err);if(activityStarted&&this.turn===turn&&this.p.epoch===epoch)this.finishToolActivity(e.id,{status:'error',error:result.errors?.length?`${result.code} · ${result.errors[0]?.message||err.message}`:err.message,next:'需要修正输入或重新询问'});else if(activityStarted)this.discardToolActivity(e.id);}await this.wire({type:'tool_response',id:e.id,result})}
 if(e.type==='turn_end'){this.clearHostPermissions();this.permissionRequest=null;this.busy=false;this.activeToolActivities.clear();this.turn=null;this.turnReference=null;this.turnVisualBoardId=null;this.activeMessage=null;this.ui.activity('');this.ui.update()}}
 async execute(name,a){
  const p=this.p,visualBoardId=this.visualBoardId(),executionTurn=this.turn,executionEpoch=p.epoch;
  if(!/^(get_|read_|validate_)/.test(name)&&this.ui.locked())throw Error('画板正在拖曳或运算，请稍后重试');
  if(releaseToolNames.has(name))return executeReleaseTool(this,name,a);
  if(experienceToolNames.has(name))return executeExperienceTool(this,name,a);
  if(understandingToolNames.has(name))return executeUnderstandingTool(this,name,a);
  if(workpieceToolNames.has(name))return executeWorkpieceTool(this,name,a);
  if(name==='get_context')return this.context();
  if(visualTools.has(name))return this.visualTool(name,a);
  if(name==='get_purpose_scheme_capabilities')return p.purposeSchemeCapabilities({offset:a.offset,limit:a.limit,sourceId:a.source_id});
  if(name==='set_node_documentation'){const result=setNodeDocumentation(p,a.node_id,a.documentation,{schemeId:a.scheme_id});this.ui.refresh();return result;}
  if(name==='rename_flow_node'){const result=p.renameFlowNode(a.node_id,a.title,{schemeId:a.scheme_id});this.ui.refresh();return result;}
  if(name==='set_flow_node_disabled'){const result=p.setFlowNodeDisabled(a.node_id,a.disabled,{schemeId:a.scheme_id});this.ui.refresh();return result;}
  if(name==='validate_purpose_scheme')return p.validatePurposeScheme(parseSchemeProposal(a.scheme_json),{mode:'scheme',bindCurrentSources:a.bind_current_sources===true});
  if(name==='get_purpose_scheme')return {scheme:p.purposeScheme,pendingProposal:p.data.pendingPurposeScheme||null,compilation:p.compilePurposeScheme()};
  if(name==='set_purpose_scheme'){const result=p.setPurposeScheme(parseSchemeProposal(a.scheme_json),{bindCurrentSources:a.bind_current_sources===true,actor:'agent'});this.ui.refresh();return result;}
  if(name==='adopt_purpose_scheme'){const result=p.adoptPurposeSchemeProposal(a.proposal_id);this.ui.refresh();return result;}
  if(name==='reject_purpose_scheme'){const result=p.rejectPurposeSchemeProposal(a.proposal_id,a.reason);this.ui.refresh();return result;}
  if(name==='get_algorithm_context'){for(const id of a.image_ids||[p.image?.id])if(id)await p.ensureImagePixels?.(id);return algorithmContext(p,{imageIds:a.image_ids});}
  if(name==='install_algorithm_packages'){if(typeof a.reason!=='string'||!a.reason.trim())throw Error('请记录此依赖用于哪个算法');this.ui.activity('正在补装算法依赖…');const installed=await(this.ui.installAlgorithmPackages?this.ui.installAlgorithmPackages(a):invoke('install_cv_packages',{packages:a.packages,timeoutSeconds:a.timeout_seconds??300}));p.event('algorithm_dependencies_changed',{packages:a.packages,reason:a.reason,status:installed.status,environment:installed.environment});return installed;}
  if(name==='run_algorithm'){const inputStamp=this.stamp(),intentBinding=visualBoardId?captureBoardIntent(p,{boardId:visualBoardId,itemIds:inputStamp.marks.map(i=>i.id)}):null;this.ui.activity('正在执行算法程序并保存中间图…');const run=this.ui.runAlgorithm?await this.ui.runAlgorithm(a,visualBoardId?{stayOnBoard:true,boardId:visualBoardId}:undefined):await runAlgorithm(p,a,request=>invoke('execute_cv_algorithm',{request}));if(visualBoardId&&(this.turn!==executionTurn||p.epoch!==executionEpoch))throw Error('对话已停止或项目已变更，实算图像未加入画板');if(intentBinding)run.intentBinding=intentBinding;try{assertAgentInputs(inputStamp,this.stamp(),{tool:name,args:a})}catch(error){run.inputImpact={status:'STALE',...error.details};throw error;}const summary=compactAlgorithmRun(run);return visualBoardId?{...summary,visual:await this.publishVisualRun({run_id:run.runId})}:summary;}
  if(name==='get_algorithm_run')return readAgentAlgorithmRun(this,a);
  if(name==='select_image'){if(!p.data.images.some(i=>i.id===a.image_id))throw Error('图片不存在');await p.selectImage(a.image_id);this.ui.refresh?.();return this.context();}
  if(name==='read_reference')return readReferenceText(p,a);
  throw Error('未授权工具：'+name);
 }
 async send(text,image,visual){
  if(await this.command(text))return;
  if(!this.connected)throw Error('请先连接 Agent');
  if(!this.model)throw Error('尚无可用模型，请先登录服务商');
  if(this.busy||this.preparing||this.profileUpdating)throw Error('请先停止或等候目前 Agent 操作');
  const generation=++this.sendGeneration,epoch=this.p.epoch,reference=metadata(this.ui.reference?.()||null);
  if(reference?.kind==='program_flow')programFlowAgentReference(reference);
  const supplied=visual?.conversation||reference?.conversation||{},validId=value=>typeof value==='string'&&value.length>0&&value.length<=200&&!/[\u0000-\u001f]/.test(value);
  if(Object.entries(supplied).some(([key,value])=>['threadId','parentThreadId','parentTurnId','turnId'].includes(key)&&!validId(value)))throw Error('对话thread/turn识别格式无效');
  const turnRole=normalizeAgentRole(visual?.role||this.activeRole||'all');
  const defaultMainThread=this.p.data.agentConversationId||this.mainThreadId;
  const scopedMainThread=turnRole!=='all'?`${defaultMainThread}:role:${turnRole}`:defaultMainThread;
  const conversation={threadId:supplied.threadId||scopedMainThread,turnId:supplied.turnId||crypto.randomUUID(),...(supplied.parentThreadId?{parentThreadId:supplied.parentThreadId}:{}),...(supplied.parentTurnId?{parentTurnId:supplied.parentTurnId}:{})};
  this.preparing=true;
  let images,attachments,snapshot,contentBoardId,imageKeys=[];
  try{
   const content=visual??null;
   if(generation!==this.sendGeneration||epoch!==this.p.epoch)throw Error('传送已取消或项目已变更，草稿已保留');
   images=[...(image?[image]:[]),...(content?.images||[])].map(imagePart);
   // A board reference is metadata, not consent to resend every image on it.
   if(images.length){this.requireVision();if(images.length>16||images.reduce((n,i)=>n+i.data.length,0)>89_478_488)throw Error('一次最多传送 16 张、合计 64 MiB 的图片，草稿已保留')}
   if(['codex','agy'].includes(this.runtime?.activeAdapter?.id)&&images.length&&!visual?.forceResend){
    this.sentVisualKeys??=new Set();
    const unique=[];
    for(const part of images){const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(part.data)))).map(v=>v.toString(16).padStart(2,'0')).join('');const key=`${this.sessionNamespace}:${epoch}:${conversation.threadId}:${digest}`;if(image||!this.sentVisualKeys.has(key)&&!imageKeys.includes(key)){if(!imageKeys.includes(key))imageKeys.push(key);unique.push(part);}}
    images=unique;
   }
   if(generation!==this.sendGeneration||epoch!==this.p.epoch)throw Error('传送已取消或项目已变更，草稿已保留');
   attachments=metadata(content?.attachments||[]);
   snapshot=metadata(content?.snapshot||(reference?.kind==='program_flow'?null:reference?.snapshot)||null);contentBoardId=content?.snapshot?.id||null;
  }finally{if(generation===this.sendGeneration)this.preparing=false}
  this.turnRole=turnRole;this.turnConversation=conversation;this.lastRuntimeSession=null;this.lastTurnError=null;this.turnReference=reference;this.turnVisualBoardId=reference?.kind==='visual_inquiry'?(snapshot?.id||reference.snapshot?.id||null):(['program_flow','canvas_consultation','canvas_classification','geometry_tuning','project_acceptance'].includes(reference?.kind)?reference.boardId||contentBoardId||null:contentBoardId||null);this.busy=true;this.turn=crypto.randomUUID();this.turnEpoch=epoch;this.turnResourceReads=[];this.turnTrace=[];this.expectedStamp=this.stamp();this.activeMessage=null;
  this.record('user',text,{...(reference?{reference}:{}),...(attachments.length?{attachments}:{}),...(snapshot?{visualSnapshot:snapshot}:{})});
  this.ui.activity('Agent 正在理解目前工作…');
  const history=this.p.data.chat.filter(x=>['user','assistant'].includes(x.role)&&(x.canvasThreadId||'main')===conversation.threadId).slice(-10,-1).map(x=>({role:x.role,text:x.text,...(x.reference?.kind==='program_flow'?{reference:programFlowAgentReference(x.reference)}:{}),...(x.attachments?.length?{attachments:compactMeta(x.attachments)}:{}),...(x.visualSnapshot?{visualSnapshot:{id:x.visualSnapshot.id,revision:x.visualSnapshot.revision,itemCount:x.visualSnapshot.items?.length||0}}:{})}));
  const savedTurns=(visual?.contextTurns??(history.length?[]:savedThreadTurns(this.p,conversation.threadId))).filter(turn=>!turn.threadId||turn.threadId===conversation.threadId).map(turn=>({question:turn.question,messages:(turn.messages||[]).filter(m=>['user','assistant'].includes(m.role)).map(m=>({role:m.role,text:m.text})),snapshotRevision:turn.snapshotRevision,...(turn.reference?.kind==='program_flow'?{reference:programFlowAgentReference(turn.reference)}:{})}));
  const parentHistory=conversation.parentThreadId?branchThreadMessages(this.p,conversation.parentThreadId,conversation.parentTurnId).slice(-8):[];
  const message=text+'\n对话范围：'+JSON.stringify(conversation)+(savedTurns.length?'\n本问题保存文字（工具上下文需重新读取）：'+JSON.stringify(savedTurns):'')+(parentHistory.length?'\n明确分支来源文字：'+JSON.stringify(parentHistory):'')+'\n回复呈现：每次工具操作前先用一句话说明要核对的问题；完成后用「已确认、已修改、实算结果、下一步」整理，不要只回复收到或只列工具名称。\n图片政策：画板引用默认为摘要，不代表已读像素；需要时以 get_visual_image 按 ID 读取相关图片。历史图片不自动重送。实算产物默认只保存，不铺到画板。\n自主执行授权：本工作区已授权 Agent 直接读取、实算、修改项目与保存草稿；不要向人请求工具批准，也不要把可用默认或 UNKNOWN 转成问题。只有缺少不可推导的人类规格、法律／外部发布决策或不可逆高影响行动时才询问；其余自行选择保守方案并继续。\n目前项目状态（原图坐标）：'+JSON.stringify(agentPromptContext(this.context()))+'\n最近对话：'+JSON.stringify(history)+(reference?.kind==='program_flow'?'\n流程提问范围：'+(reference.scope==='whole-flow'?'整个方案流程；请依全部节点与连线处理问题。':'指定节点 '+reference.graph.selectedNodeId+'；完整图只供核对前后依赖。')+' 保存引用是历史快照，修改前先用 get_purpose_scheme 核对现行方案与可用能力。节点文档用 set_node_documentation 自由编写，说明设计理由与已知限制，无固定三栏；仅改显示名称请用 rename_flow_node，稳定节点 ID、程序及既有执行有效性会保留；读取 scheme.presentation.nodeTitles 取得最新显示名。set_purpose_scheme 用于实际方案修改，会使既有执行过期。':'')+(reference?.kind==='geometry_tuning'?'\n指定工具调参范围：'+JSON.stringify(reference)+'。先 get_geometry_tools 与 get_visual_image 核对当前工具、原图、搜寻区及诊断；仅 tune_geometry_tool 可更新此人类指定工具，提供最新 expected_revision 及参数调整理由，宿主会真实重算。新候选需人类确认；不要用标注或另写脚本冒充修改了原工具。':'')+(reference?.kind==='canvas_consultation'?'\n咨询回合：'+JSON.stringify({boardId:reference.boardId,cardId:reference.cardId,sourceId:reference.sourceId})+'。先 get_canvas_consultations 读取最新人类回答，更新对应实际规格并用 apply_canvas_consultation 保存核对回执。问题消失或回答已保存都不等于已采用；不得只回复已收到。若仍歧义，先保存未决状态并继续可逆工作；只有下一步无法安全表达且必须由人决定时才询问。':'')+(snapshot?'\n本次视觉问询固定快照：'+JSON.stringify(compactVisualSnapshot(snapshot)):'');
  try{await this.wire({type:'prompt',id:this.turn,message,images,...(turnRole!=='all'?{agent_role:turnRole}:{}),...(['codex','agy'].includes(this.runtime?.activeAdapter?.id)&&text.trim().startsWith('/')?{native_command:text.trim()}:{}),session_key:`${this.sessionNamespace}:${epoch}:${conversation.threadId}`,thread_id:conversation.threadId,project_key:this.p.data.visualInquiry?.boards?.[0]?.id||null,parent_thread_id:conversation.parentThreadId,parent_turn_id:conversation.parentTurnId,saved_history_count:history.length+savedTurns.length+parentHistory.length});for(const key of imageKeys)this.sentVisualKeys.add(key);while(this.sentVisualKeys?.size>128)this.sentVisualKeys.delete(this.sentVisualKeys.values().next().value);}catch(e){this.turnError('SEND_FAILED',e.message);this.busy=false;this.turn=null;this.turnReference=null;this.turnVisualBoardId=null;this.ui.activity('');this.record('system','传送失败：'+e.message);throw e}
 }
}
