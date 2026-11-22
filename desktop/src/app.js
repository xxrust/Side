import {installProjectResources} from './project-resources.js';
import {fittedPreviewLimit} from './display-preview.js';
import {readCompleteInspectionRun} from './inspection-run-details.js';
import {yieldForPresentation,prepareInputDisplay} from './presentation-yield.js';
import {prepareInspectionRuntime} from './inspection-runtime-preparation.js';
import {createInspectionArchive} from './inspection-archive.js';
import {jsonSnapshot} from './json-snapshot.js';
import {installInspectionStopShortcut} from './inspection-stop-shortcut.js';
import {installProjectDocumentOpen} from './project-document-open.js';
import {sourceFilterRunOptions} from './source-classification-filter.js';
import {ImageManagerView} from './image-manager-view.js';
import {confirmImportMeaning,imageManagerTasks} from './image-manager-model.js';
import {readReferenceFiles,chooseReferenceFiles} from './reference-import.js';
import {installImageMentions} from './image-mentions.js';
import {mountProjectRail} from './project-rail-controls.js';
import {renderMainOntologyHub} from './main-ontology-hub.js';
import {discussUnderstanding} from './project-understanding-view.js';
import {AGENT_ROLES,normalizeAgentRole,roleDescriptor} from './agent-roles.js';
import {createRoleMascot} from './agent-role-avatars.js';
import {buildDiscussionLedger} from './understanding-discussion-ledger.js';
import {createExecutionViewScheduler,createCompletionViewUpdates} from './execution-view-scheduler.js';
import {loadSourceDecisionEvidence} from './source-decision-evidence.js';
import {isWorkpiecePlan} from './workpiece-plan.js';
import {activeWorkpieceExecution,completedWorkpiece} from './workpiece-live-state.js';
import {createInspectionRecords,restoreCurrentOutputRecord,loadCurrentOutputImage} from './inspection-records.js';
import {DEFAULT_BATCH_ARTIFACT_RETENTION} from './artifact-retention.js';
import {createExternalRunFiles} from './external-run-files.js';
import {createExternalFilesView} from './external-files-view.js';
import {mountPurposeWorkspace} from './purpose-workspace-view.js';
let purposeWorkspaceView=null;
import {confirmAction} from './confirm-action.js';
import {captureTrialSnapshot,TrialHistory} from './solution-versions-trials.js';
import {serializeProject} from './project-serialization.js';
import {findPortableRecovery,rebuildPortableProgram} from './portable-program-service.js';
import {createSolutionVersionApi} from './solution-versions.js';
import {SolutionVersionsView} from './solution-versions-view.js';
import {listen} from '@tauri-apps/api/event';
import {AppSession,browserSessionStore,compactSessionProject} from './app-session.js';
import {iconButton,iconLabelButton} from './ui-icons.js';
import {VisualInquiryView} from './visual-inquiry-view.js';
import {VisualImageSources} from './visual-image-sources.js';
import {VisualAgentController} from './visual-agent-controller.js';
import {installVisualInquiryEntry} from './visual-inquiry-entry.js';
import './style.css';
import './workspace-layout.css';
import './explanation.css';
import './chat-markdown.css';
import './agent-activity-view.css';
import {renderChatMarkdown} from './chat-markdown.js';
import {ChatSheetView} from './chat-sheet.js';
import {renderAgentActivity} from './agent-activity-view.js';
import {ChatArtifactView} from './chat-artifact-renderer.js';
import './chat-artifact-renderer.css';
import {createVisualAssetLibrary} from './visual-asset-library.js';
import {VisualAssetLibraryView} from './visual-asset-library-view.js';
import {invoke,isTauri,Channel} from '@tauri-apps/api/core';
import {createNativeSessionExecutor} from './native-session-bridge.js';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {Workspace} from './workspace.js';
import {pinnedAlgorithmRuns} from './workpiece-runner.js';
import {decode,decodeBytes} from './image.js';
import {Board} from './canvas.js';
import {Agent} from './agent.js';
import {trialEdgeSearch} from './agent-line-tools.js';
import {runDatasetScheme,readDatasetExecution,runPurposeScheme,runAlgorithm,readAlgorithmRun,describeAlgorithmRun,algorithmRunCurrent,algorithmContext,adaptNativePipelineResponse} from './algorithm-workspace.js';
import {proposeAlgorithmPresentation,readAlgorithmPresentation} from './algorithm-presentation.js';
import {adoptAlgorithmOutput,readCurrentAlgorithmOutput,clearAlgorithmOutput,algorithmOutputSummaries} from './algorithm-pipeline.js';
import {AlgorithmPresentationView} from './algorithm-presentation-view.js';
import {AlgorithmRunView} from './algorithm-run-view.js';
import {PlanView} from './plan-view.js';
import {PipelineView} from './pipeline-view.js';
import {ForegroundView} from './foreground-view.js';
import {ToolHelp} from './tool-help.js';
import {ImageStrip} from './image-strip.js';
import {ForegroundCandidateCache} from './foreground-candidate-cache.js';
import {foregroundParameters} from './foreground-params.js';
import './side-theme.css';
const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n},btn=(text,fn,cls)=>{const b=el('button',text,cls);b.type='button';b.onclick=()=>guard(fn);return b};
for(const [id,icon,label,key]of [['drawRect','rect','矩形','R'],['drawPen','pen','钢笔','P'],['editShape','select','选取','V'],['undo','undo','撤销','⌘Z / Ctrl+Z'],['zoomOut','zoom-out','缩小',''],['zoomIn','zoom-in','放大',''],['zoomFit','fit','适合画面','']])iconButton($(id),icon,label,key);
if($('maximizeCanvas'))$('maximizeCanvas').onclick=()=>{const area=$('boardArea');area.classList.toggle('is-maximized');$('maximizeCanvas').textContent=area.classList.contains('is-maximized')?'恢复大小':'最大化';requestAnimationFrame(()=>board.paint())};
for(const [id,icon,label]of [['clearQuote','close','清除引用'],['traceZoomOut','zoom-out','缩小'],['traceZoomIn','zoom-in','放大'],['traceFit','fit','适合画面'],['traceToolHelp','help','查看此工具说明'],['evidencePrev','previous','上一组'],['evidenceNext','next','下一组'],['refPrev','previous','上一段'],['refNext','next','下一段'],['cancelAuth','close','关闭登录']])iconButton($(id),icon,label);
for(const control of document.querySelectorAll('[data-close]'))iconButton(control,'close',control.getAttribute('aria-label')||'关闭');
 for(const [id,icon,label]of [['openVisualInquiry','images','视觉问询'],['newProject','new-project','新项目'],['openProject','folder','打开项目'],['saveProject','save','保存'],['exportProject','export','导出'],['traceCompare','compare','前后对照'],['traceOverlay','overlay','叠回原图'],['traceMetadata','info','来源详情'],['refOpen','file','打开原件'],['connectPi','rerun','重新连接 Agent'],['openLogin','settings','登录／管理帐户']])iconLabelButton($(id),icon,label);
const names=['图片与成像配置','工件参考资料','识别并确认工件','部件与关系','品质示教','Agent 建立方案','验证与发布'];
const descriptions=['原图与尺寸依据一起保存；像元和倍率可明示未知，物理尺寸须实测标定。','先提供工件资料，Agent 在识别前就能取得可读内容；可略过、随时补充。','先看范围候选；可直接采用，或用矩形／钢笔修正整体。','指出有哪些对象、如何组成及彼此关系；没有预定部件名称。','每次教一项问题：正反例、原因、检查对象与判定依据一起澄清。','说明检测目标，直接建立可执行方案；逐步查看图像、量测与适用边界。','算法答案与人工答案分开比对；只有目前版本通过独立验证才可发布。'];
const project=new Workspace();
project.nativePipelineExecute=isTauri()?request=>invoke('execute_native_pipeline',{request}):null;
project.configureImageStore({decode,decodeBytes,readAssetBytes:ref=>{const {root,...asset}=ref;return invoke('read_workspace_image_bytes',{root,asset});},readAsset:ref=>{const {root,...asset}=ref;return invoke('read_workspace_asset',{root,asset});}});let openedProjectTitle='',page=6,referencePage=0,targetPage=0,checkPage=0,resultPage=0,working=false,stopRequested=false,sessionBooting=false,selectedTargetId=project.workflow.workpiece.id,activeCheckId=null,editingPart=null,editingCheck=null,editingImage=null,referenceId=null,referenceTextPage=0,calibrationLine=null,authPrompt=null,authUrl=null,lastChat='',authProviders=[],evidencePage=0,edgeSelection=null;
const projectJobs=new Map();
let historyLocation={path:null,projectId:null},historySaveError='';
let edgeHistoryTicket=null;
let agentProfile=null,agentProfileDraft=null,agentPackagePage=0,profileSaving=false;
let foregroundAnalysis=null,quotedToolReference=null,savingProject=false,closing=false;
const foregroundCache=new ForegroundCandidateCache(),foregroundPending=new Map();let foregroundDisplay=null;
const status=s=>{$('inlineStatus').textContent=[s,historySaveError].filter(Boolean).join(' · ')};
const visualLibrary=createVisualAssetLibrary();
const chatArtifacts=new ChatArtifactView({onError:status,preparePreview:isTauri()?async({document})=>{const result=await invoke('create_visual_preview',{document});return {url:result.url,dispose:()=>invoke('release_visual_preview',{id:result.id}).catch(()=>{})}}:undefined,onSave:snapshot=>collectDiagram(snapshot)});
const assetLibraryView=new VisualAssetLibraryView({library:visualLibrary,onError:status,onPreview:record=>chatArtifacts.open({source:record.content,language:record.entry?.mime==='image/svg+xml'?'svg':'html',title:record.entry?.title}),onInsert:insertSavedVisual});
function collectDiagram(snapshot){const dialog=assetLibraryView.collect({content:snapshot.source,mimeType:snapshot.language==='svg'?'image/svg+xml':'text/html',title:snapshot.title||'Agent 图解',role:'schematic',provenance:{kind:'agent-chat-diagram',author:'agent',messageId:String(snapshot.origin?.sourceMessageAt||snapshot.origin?.sourceChatIndex||''),capturedAt:new Date().toISOString()}});return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.dataset.saved==='true'),{once:true}));}
function renderAgentMessage(message,origin={}){chatArtifacts.syncEpoch(project.epoch);return renderChatMarkdown(message.text,{allowHttp:!isTauri(),renderTable:metadata=>chatSheets.card(metadata,{...origin,epoch:project.epoch}),renderVisual:metadata=>{const box=el('div',undefined,'chat-visual-artifact'),card=chatArtifacts.card(metadata,{...origin,epoch:project.epoch});if(!card)return null;box.append(card);const save=btn('💌',()=>collectDiagram({...metadata,origin}), 'chat-visual-collect');save.title='收藏原始图解到资产库';save.setAttribute('aria-label','收藏图解：'+(metadata.title||'Agent 图解'));box.append(save);return box;},openLink:url=>guard(()=>isTauri()?invoke('open_auth_url',{url}):window.open(url,'_blank','noopener'))});}
async function insertSavedVisual(record){if(record.content){chatArtifacts.open({source:record.content,language:record.entry.mime==='image/svg+xml'?'svg':'html',title:record.entry.title});return;}const raster=await decode(record.dataUrl);const result=project.addInquiryImage({label:record.entry.title,kind:'figure',dataURL:record.dataUrl,width:raster.width,height:raster.height,source:{kind:'reusable-visual-library',assetLibraryId:record.entry.id,artifactSha256:record.entry.sha256,coordinateSpace:'historical-asset-pixels',captureMethod:'saved-visual-reference',historicalProvenance:record.entry.provenance}},{boardId:inquiryView.board()?.id,actor:'human'});await inquiryView.open({boardId:result.board.id});inquiryView.selected=new Set([result.item.id]);inquiryView.fit();return {boardId:result.board.id,itemId:result.item.id};}
async function showSavedVisual({asset_id,caption}){const record=await visualLibrary.get({id:asset_id});if(record.content){agent.record('assistant',(caption||record.entry.title)+'\n\n```'+(record.entry.mime==='image/svg+xml'?'svg':'html')+'\n'+record.content+'\n```',{reusedVisualAssetId:asset_id});}else{const raster=await decode(record.dataUrl),asset=project.registerInquiryAsset({label:record.entry.title,kind:'figure',dataURL:record.dataUrl,width:raster.width,height:raster.height,source:{kind:'reusable-visual-library',assetLibraryId:asset_id,artifactSha256:record.entry.sha256,coordinateSpace:'historical-asset-pixels',captureMethod:'saved-visual-reference',historicalProvenance:record.entry.provenance}},{actor:'agent'});agent.record('assistant',caption||record.entry.title,{attachments:[{assetId:asset.id,label:asset.label}],reusedVisualAssetId:asset_id});}project.event('reusable_visual_shown',{assetId:asset_id,role:record.entry.role});return {displayed:true,assetId:asset_id,role:record.entry.role,scope:record.entry.scope};}
const chatSheets=new ChatSheetView({onAsk:quoteSheet,onError:status,openLink:url=>isTauri()?invoke('open_auth_url',{url}):window.open(url,'_blank','noopener'),onExport:async({content,filename,type})=>{if(isTauri())return !!await invoke('save_file',{content,report:true});await download(content,filename,type);return true}});
const board=new Board($('board'),project,{status,select:id=>{selectedTargetId=id;render()},candidate:c=>{board.suggestedId=c.id;status('已选候选，按「采用工件并继续」确认');renderNext()},calibrate:line=>{calibrationLine=line;$('calibrationPixels').textContent=`已选 ${line.pixels.toFixed(3)} px`;$('knownLength').value='';$('knownSource').value='';$('calibrationDialog').showModal()}});
const inspectionArchive=createInspectionArchive({invoke,project,onChange:updateArchiveStatus,onError:error=>status(String(error?.message||error))});
if(isTauri())listen('inspection-archive-changed',event=>inspectionArchive.notify(event.payload)).catch(error=>status('归档通知未连接，继续轮询：'+String(error?.message||error)));
const inspectionRecords=createInspectionRecords(invoke,inspectionArchive);
function updateArchiveStatus(state){
 if(import.meta.env.VITE_INSPECTION_QA==='1')globalThis.AgentCVDesktop?.qaArchiveStatus?.(state);
 const items=state.items||[],failed=items.filter(i=>i.status==='FAILED').length,waiting=items.filter(i=>i.status==='PENDING'||i.status==='WRITING').length;
 let badge=$('inspectionArchiveStatus');if(!badge){badge=document.createElement('button');badge.type='button';badge.id='inspectionArchiveStatus';badge.setAttribute('role','status');badge.onclick=()=>guard(()=>inspectionArchive.retryFailed());$('inlineStatus').after(badge);}
 badge.disabled=!failed;badge.title=failed?'点击重试归档':'后台归档状态';
 badge.textContent=failed?` · 归档失败 ${failed} 件`:waiting?` · 检测完成，待归档 ${waiting} 件`:' · 归档完成';
}
const externalFilesView=createExternalFilesView({api:createExternalRunFiles(invoke),onError:status});
const algorithmView=new AlgorithmRunView({loadRunDetails:async(run,guard)=>{const local=project.data.algorithmRuns.find(item=>item.runId===run.runId);if(!local)throw Error('此运算已离开目前工作区，请从封存记录开启');const loaded=await readCompleteInspectionRun(project,local,inspectionRecords,guard);return describeAlgorithmRun(project,loaded.run);},onOpenExternal:(run,kind)=>isTauri()?externalFilesView.open(run,kind).catch(error=>status(error.message)):status('请在桌面版打开执行文件'),isCurrent:(_source,run)=>algorithmRunCurrent(project,run),onReference:async({run,artifact})=>{try{const reference=project.registerInquiryAsset({label:run.title+' · '+artifact.name,kind:'figure',dataURL:artifact.dataUrl||artifact.dataURL,width:artifact.width,height:artifact.height,source:{...run.source,runId:run.runId,codeSha256:run.codeSha256,artifactId:artifact.id,artifactSha256:artifact.sha256,stage:'TRIAL',author:'agent',captureMethod:'algorithm-program-output',currentAtCapture:algorithmRunCurrent(project,run)}},{actor:'human'});algorithmView.close();const added=project.addInquiryImage(reference,{actor:'human'});await inquiryView.open({boardId:added.board.id});}catch(error){status(error.message)}}});
const presentationView=new AlgorithmPresentationView({project,onError:status,onEvidence:(runId,section)=>algorithmView.open(readAlgorithmRun(project,runId),{section}),onRerun:rerunActiveAlgorithm,onLegacy:()=>{project.checkpoint();project.data.activeAlgorithmPresentationId=null;clearAlgorithmOutput(project);project.event('algorithm_presentation_closed',{});render();},onUpdate:render,onAdopt:adoptProgramOutput,measurement:()=>readCurrentAlgorithmOutput(project),onReference:async(runId,artifactId)=>{const run=readAlgorithmRun(project,runId);if(await algorithmView.open(run,{artifactId}))algorithmView.reference();}});
const AUTO_ADOPT_STORAGE_KEY='agentcv.allowAutoAdoptScheme';
function readAutoAdoptPreference(){try{return globalThis.localStorage?.getItem?.(AUTO_ADOPT_STORAGE_KEY)==='1'}catch{return false}}
function writeAutoAdoptPreference(enabled){try{if(enabled)globalThis.localStorage?.setItem?.(AUTO_ADOPT_STORAGE_KEY,'1');else globalThis.localStorage?.removeItem?.(AUTO_ADOPT_STORAGE_KEY);}catch{}}
let allowAutoAdoptScheme=readAutoAdoptPreference();
function setAutoAdoptSchemePreference(enabled){allowAutoAdoptScheme=Boolean(enabled);writeAutoAdoptPreference(allowAutoAdoptScheme);renderAgentSettings();renderApprovalBanner(agent.hostPermissionSnapshot?.()||[]);status(allowAutoAdoptScheme?'已开启：Agent 编译通过的候选方案将自动采用':'已关闭：Agent 采用候选方案前将请求人工批准')}
const ACTIVE_ROLE_STORAGE_KEY='agentcv.activeAgentRole';
function readActiveRolePreference(){try{const raw=globalThis.localStorage?.getItem?.(ACTIVE_ROLE_STORAGE_KEY);return raw==='algorithm'||raw==='ontology'?raw:'ontology'}catch{return 'ontology'}}
function writeActiveRolePreference(role){try{globalThis.localStorage?.setItem?.(ACTIVE_ROLE_STORAGE_KEY,role);}catch{}}
let activeAgentRole=readActiveRolePreference();
const roleDrafts={ontology:'',algorithm:''};
const roleQuotedTexts={ontology:'',algorithm:''};
let lastAgentRoleBar='';
function roleEnabledInDom(){return Boolean(document.getElementById('agentRoleTabs'))}
function hasExplicitAgentRole(){return agent.role?.()==='ontology'||agent.role?.()==='algorithm'}
function detectRoleFromReference(reference,explicitRole){
 if(explicitRole==='ontology'||explicitRole==='algorithm')return explicitRole;
 const kind=reference?.kind||'';
 if(['program_flow','pipeline_evidence','geometry_tuning','algorithm_run','pipeline_node'].includes(kind))return 'algorithm';
 if(['visual_inquiry','canvas_consultation','canvas_classification'].includes(kind))return 'ontology';
 return null;
}
function countMessagesByRole(){
 const counts={ontology:0,algorithm:0};
 for(const m of project.data.chat||[]){
  if(m.role!=='user'&&m.role!=='assistant')continue;
  counts[m.agentRole==='algorithm'?'algorithm':'ontology']++;
 }
 return counts;
}
function renderAgentRoleBar(){
 if(!roleEnabledInDom())return;
 const panel=document.querySelector('.agent-panel');
 if(panel)panel.dataset.agentRole=activeAgentRole;
 for(const [id,roleId] of [['roleTabOntology','ontology'],['roleTabAlgorithm','algorithm']]){
  const tab=document.getElementById(id);
  if(tab&&!tab.onclick)tab.onclick=()=>switchAgentRole(roleId,{announce:true});
 }
 const handoffBtn=document.getElementById('agentRoleHandoff');
 if(handoffBtn&&!handoffBtn.onclick)handoffBtn.onclick=()=>guard(()=>handleRoleHandoff());
 const counts=countMessagesByRole();
 const ledgerOpen=buildDiscussionLedger(project).counts.undiscussed;
 const runningRole=agent.busy?normalizeAgentRole(agent.turnRole):'all';
 const signature=JSON.stringify([project.epoch,activeAgentRole,counts.ontology,counts.algorithm,ledgerOpen,runningRole,Boolean(agent.busy)]);
 if(signature===lastAgentRoleBar)return;
 lastAgentRoleBar=signature;
 for(const roleId of ['ontology','algorithm']){
  const tab=document.getElementById(roleId==='ontology'?'roleTabOntology':'roleTabAlgorithm');
  if(!tab)continue;
  const desc=roleDescriptor(roleId);
  const selected=roleId===activeAgentRole;
  tab.setAttribute('aria-selected',String(selected));
  tab.dataset.role=roleId;
  tab.classList.toggle('is-active',selected);
  const meta=el('span',undefined,'agent-role-tab-meta');
  meta.append(el('strong',`${desc.nickname} · ${desc.shortLabel}`,'agent-role-tab-name'));
  const countLabel=counts[roleId]?`${counts[roleId]} 则对话`:(roleId==='ontology'&&ledgerOpen?`待对齐 ${ledgerOpen}`:'待命');
  meta.append(el('small',countLabel,'agent-role-tab-sub'));
  const parts=[createRoleMascot(roleId,{size:28,compact:true}),meta];
  if(runningRole===roleId)parts.push(el('span','执行中','agent-role-tab-live'));
  tab.replaceChildren(...parts);
 }
 const activeDesc=roleDescriptor(activeAgentRole);
 const mascotHost=document.getElementById('agentRoleMascot');
 if(mascotHost)mascotHost.replaceChildren(createRoleMascot(activeAgentRole,{size:46,compact:false}));
 const titleEl=document.getElementById('agentRoleTitle');
 if(titleEl)titleEl.textContent=`${activeDesc.nickname} · ${activeDesc.label}`;
 const taglineEl=document.getElementById('agentRoleTagline');
 if(taglineEl)taglineEl.textContent=activeDesc.tagline;
 if(handoffBtn){
  handoffBtn.textContent=activeDesc.handoffLabel;
  handoffBtn.title=activeAgentRole==='ontology'
   ?'带上目前本体共识与待决项，交由算法设计／调整算法'
   :'切换回本体，理清对象定义、缺陷分类或规格边界';
 }
 const input=document.getElementById('chatInput');
 if(input){
  input.placeholder=activeAgentRole==='ontology'
   ?'和本体对齐：说明目标、对象、缺陷含义，或贴上图像理清（Enter 发送，Shift+Enter 换行）'
   :'请算法设计或执行算法：贴上规则、测试图片或比较回归结果（Enter 发送，Shift+Enter 换行）';
 }
}
function buildOntologyHandoffBrief(){
 const ledger=buildDiscussionLedger(project);
 const goalText=ledger.doc?.goal?.trim()||'（本体目标尚未定案，请先读取 get_project_understanding / get_project_acceptance）';
 const confirmedLines=ledger.discussed.slice(0,6).map(item=>`- [${item.topicLabel}] ${item.title}`);
 const openItems=[...ledger.inDiscussion,...ledger.undiscussed].slice(0,5).map(item=>`- [${item.topicLabel}] ${item.title}`);
 const pendingProposal=project.data.pendingPurposeScheme;
 const lines=[
  '【来自本体顾问的规格交接】',
  `一、检测目标：${goalText}`,
  `二、已确认依据（${ledger.discussed.length} 项）：`,
  ...(confirmedLines.length?confirmedLines:['- （尚无已定案条目，请先向本体顾问与人类确认）']),
  `三、待确认／暂定假设（${ledger.inDiscussion.length+ledger.undiscussed.length} 项）：`,
  ...(openItems.length?openItems:['- （目前无未决事项）']),
 ];
 if(pendingProposal?.compilation?.schemeFingerprint){
  lines.push(`四、待审候选方案：指纹 ${pendingProposal.compilation.schemeFingerprint.slice(0,12)}（尚未替换正式方案）`);
 }
 lines.push('请算法接手：先调用 get_project_understanding 与 get_project_acceptance 载入最新本体与分类真值，提出算子方案并确保不改写已定分类含义。');
 return lines.join('\n');
}
function switchAgentRole(nextRole,{announce=false,force=false}={}){
 const normalized=nextRole==='algorithm'?'algorithm':'ontology';
 const changed=activeAgentRole!==normalized;
 const input=document.getElementById('chatInput');
 if(changed){
  if(input)roleDrafts[activeAgentRole]=input.value;
  activeAgentRole=normalized;
  writeActiveRolePreference(normalized);
 }
 if((force||roleEnabledInDom()||hasExplicitAgentRole())&&!agent.busy){
  agent.setRole(normalized);
 }
 if(changed&&input)input.value=roleDrafts[normalized]??'';
 lastAgentRoleBar='';
 renderAgentRoleBar();
 if(changed){lastChat='';renderChat();}
 if(announce&&changed){
  const desc=roleDescriptor(normalized);
  if(desc)status(`已切换至 ${desc.nickname} · ${desc.label}`);
 }
 return normalized;
}
function handleRoleHandoff(){
 const fromRole=activeAgentRole;
 const input=document.getElementById('chatInput');
 if(fromRole==='ontology'){
  const brief=buildOntologyHandoffBrief();
  switchAgentRole('algorithm',{force:true});
  if(input){
   input.value=brief;
   roleDrafts.algorithm=brief;
   roleQuotedTexts.algorithm=brief;
  }
  intentChatExpanded=true;
  render();
  input?.focus();
  status('已切换至 蒜你狠 · 算法工程师，并填入目前本体规格交接摘要；确认后按发送');
  return;
 }
 switchAgentRole('ontology',{force:true});
 if(input&&!input.value.trim()){
  const returnBrief='【从算法工程师回到本体理清】实作／回归阶段需要与人类确认以下语义或分类边界：\n- ';
  input.value=returnBrief;
  roleDrafts.ontology=returnBrief;
  roleQuotedTexts.ontology=returnBrief;
 }
 intentChatExpanded=true;
 render();
 input?.focus();
 status('已切换回 十本道 · 本体顾问；可整理要与人类理清的定义或咨询事项');
}
const agent=new Agent(project,{page:()=>page,autoAdoptScheme:()=>allowAutoAdoptScheme,switchHarness:async target=>{const data=agentProfile||await agent.profile();if(!data.adapters?.some(a=>a.id===target))throw Error(`未知执行器：${target}；可选：${(data.adapters||[]).map(a=>a.id).join(' / ')}`);agentProfileDraft=JSON.parse(JSON.stringify({...data.config,adapter:target}));await saveAgentSettings({reconnect:true});agent.record('system',`已切换 Agent 执行器（Harness）为：${data.adapters.find(a=>a.id===target)?.name||target}`);},reference:()=>currentToolReference(),visualContext:()=>visualAgent.context(),visualAction:(name,args,guard)=>visualAgent.action(name,args,guard),visualImages:reference=>visualAgent.images(reference),selection:()=>({checkId:activeCheckId,targetId:planView.targetId,stepId:planView.stepId,pipelineView:[6,7].includes(page)&&pipelineMode()?{nodeId:pipelineView.nodeId,visual:pipelineView.visual,mode:pipelineView.mode,zoom:pipelineView.zoom,diagnostics:pipelineView.showDiagnostics,explanation:pipelineView.evidenceSnapshot?.()||null}:null}),visualLibrary,inspectionRecords,openInspectionUnit,cancelExecution:()=>inspectionAbortController?.abort(),showSavedVisual,saveVisualAsset:async args=>{if(args.source_id){const asset=await visualSources.resolve(args.source_id);const {source_id,...meta}=args;return visualLibrary.save({...meta,dataUrl:asset.dataURL,title:args.title||asset.label,provenance:{kind:"saved-from-project",artifactId:asset.source?.artifactId||"",runId:asset.source?.runId||"",sourceHashes:[asset.source?.inputSha256].filter(x=>/^[a-f0-9]{64}$/i.test(x||""))}})}return visualLibrary.save(args)},locked:()=>working||!!board.drag||board.pen.length>0,go,refresh:render,setPipelineView,setInspectionView,runEdgeSearch:runEdgeTrial,algorithmEnvironment:()=>invoke('cv_runtime_info'),installAlgorithmPackages:a=>invoke('install_cv_packages',{packages:a.packages,timeoutSeconds:a.timeout_seconds??300}),runAlgorithm:runAlgorithmProgram,runPurposeScheme:runCompletePurposeScheme,startPurposeSchemeJob,readPurposeSchemeJob,showAlgorithmRun:(run,options)=>algorithmView.open(run,options),presentAlgorithm:showAlgorithmPresentation,readAlgorithmPresentation:currentAlgorithmPresentation,setAlgorithmPresentation:setAlgorithmPresentationView,adoptAlgorithmOutput:adoptProgramOutput,runCurrent,runPipeline:({imageId,batch})=>batch?batchGoalPipeline():runGoalPipeline({imageId}),settings:openAgentSettings,auth:openAuth,authEvent,activity:s=>{$('agentActivity').textContent=s},update:renderChat,propose:proposeForeground,suggest:suggest,proposeCheck:a=>openCheck(null,a),proposeLabel:a=>{editMetadata(a.image_id,a.check_id);$('expected').value=a.status;$('labelReason').value=a.reason||''}});
const planView=new PlanView({project,board,onQuote:quoteTool,onHelp:id=>toolHelp.open(id),onUpdate:render,onError:status,onRun:runCurrent,onBuild:()=>{project.buildRecipe(wf().recipe?.params||{});status('方案已生成，请逐步查看并试跑目前图片')},onAdvanced:openAlgorithm,onEdges:openEvidence,onSelectCheck:id=>{activeCheckId=id;render()},onAsk:text=>quoteMainAgent({text,role:'algorithm'})});
const pipelineView=new PipelineView({project,board,isResultCurrent:(r,i,p)=>project.isPipelineResultCurrent(r,i,p),onCreate:createGoalPipeline,onRun:runGoalPipeline,onBatch:batchGoalPipeline,onSelectImage:async id=>{await project.selectImage(id);render()},onUpdate:({nodeId,parameters})=>{project.updatePipelineParameters(nodeId,parameters);render()},onAsk:({question,reference})=>{if(reference)quoteTool({text:question,reference});else quoteMainAgent({text:question,role:'algorithm'})},onError:status});
const pipelineMode=()=>!!wf().pipelinePlan||!wf().checks.length;
async function createGoalPipeline({target,task,specification,parameters={},rules=[]}){project.createPipeline({task:target==='ring'?'annulus':target,goal:task,parameters,rules},{source:'human',specificationNote:specification||''});page=6;render();await runGoalPipeline();}
async function runGoalPipeline({imageId}={}){if(working)return;working=true;render();status('正在逐步计算本图，保存遮罩、轮廓与曲线…');try{const result=await project.runPipelineImage(imageId);pipelineView.nodeId='features';if(project.workflow.pipelinePlan?.nodes.some(n=>n.op==='shape.gear'))pipelineView.mode='compare';status('本图试算完成；点选任一步看图像证据，规格未定时只保留量测。');return result;}finally{working=false;render();}}
async function batchGoalPipeline(){if(working)return;working=true;stopRequested=false;render();try{const v=await project.validatePipelineImages((i,n)=>status(`逐张试算 ${i+1} / ${n}`),()=>stopRequested);status(`已实算 ${v.processed} / ${v.total} 张；${v.labeled?'人工比对 '+v.correct+' / '+v.labeled:'尚无与本版方案关联的人工验收答案'}`);return v;}finally{working=false;render();}}
async function setPipelineView({node_id,image_id,visual='image',mode='result',section,parameter_name}){if(!wf().pipelinePlan?.nodes.some(n=>n.id===node_id))throw Error('请指定目前方案中的有效算子');if(!['image','curves'].includes(visual)||!['input','result','compare'].includes(mode))throw Error('不支持的检视方式');if(section&&!['tool','parameters','boundary'].includes(section))throw Error('不支持的依据分类');if(image_id){if(!project.data.images.some(i=>i.id===image_id))throw Error('图片不存在');await project.selectImage(image_id);}pipelineView.closeEvidence?.();pipelineView.dialog?.close();await go(6);pipelineView.select(node_id);pipelineView.visual=visual;pipelineView.mode=mode;render();showPipelineInspection();const explanation=section?pipelineView.openEvidence(section,{parameterName:parameter_name}):null;return {page,nodeId:pipelineView.nodeId,visual:pipelineView.visual,mode:pipelineView.mode,imageId:project.image?.id,visible:pipelineInspectionDialog.open,explanation};}
let pipelineInspectionDialog=null;
function showPipelineInspection(){
 if(!pipelineInspectionDialog){
  const dialog=document.createElement('dialog');dialog.className='pipeline-inspection-dialog';dialog.setAttribute('aria-label','算子图像与依据');
  const close=document.createElement('button');close.type='button';close.textContent='返回画板';close.onclick=()=>dialog.close();
  const host=document.createElement('section');host.className='pipeline-inspection-host';dialog.append(close,host);document.body.append(dialog);
  dialog.addEventListener('close',()=>{pipelineView.closeEvidence?.();pipelineView.dialog?.close();});
  pipelineInspectionDialog=dialog;project.on(()=>{if(dialog.open)pipelineView.render();});
 }
 pipelineView.mount(pipelineInspectionDialog.querySelector('.pipeline-inspection-host'));
 if(!pipelineInspectionDialog.open)pipelineInspectionDialog.showModal();pipelineView.paint();
}
async function runAlgorithmProgram(args,{stayOnBoard=false}={}){
 if(working)throw Error('目前运算尚未结束');
 if(!isTauri())throw Error('可编程算法使用桌面 Python 执行器，请在桌面版执行');
 working=true;render();status('正在执行算法程序并保存实算图…');
  try{await installProjectResources(project,invoke);const captured=await prepareHistoryCapture({label:args.title||'算法程序实算',type:'program'});let started=false,run,nativeResponse,executedRequest;try{run=await runAlgorithm(project,args,async request=>{started=true;executedRequest=request;if(request.nativePipeline){nativeResponse=await invoke('execute_native_pipeline',{request:{image:request.nativePipeline.image[0],plan:request.nativePipeline.plan,planFingerprint:request.runtimePlan?.fingerprint||'native-plan',pixelFingerprint:request.nativePipeline.image[0].sourceSha256,inputIdentity:request.sourceBinding?.images?.[0]||{imageId:request.nativePipeline.image[0].id},}});return adaptNativePipelineResponse(nativeResponse,request);}nativeResponse=await invoke('execute_cv_algorithm',{request});return nativeResponse;});await trialHistory.finish(captured,{run});}catch(error){if(started){const observed=nativeResponse?.runId?{...nativeResponse,schema:'agentcv-algorithm-run-1',title:args.title,code:args.code,parameters:executedRequest.parameters,sourceBinding:executedRequest.sourceBinding,justification:executedRequest.justification,expectedOutputs:executedRequest.expectedOutputs,historyApplication:'NOT_APPLIED',historyApplicationReason:String(error?.message||error)}:null;await trialHistory.finish(captured,{run:observed,error});}throw error;}
  planView.close?.();planView.explanation?.close?.();pipelineView.closeEvidence?.();pipelineView.dialog?.close();
  const display=defaultAlgorithmPresentation(run);if(!stayOnBoard){if(display){proposeAlgorithmPresentation(project,{run_id:run.runId,presentation_json:JSON.stringify(display)});page=6;}else algorithmView.open(run);}status(run.status==='SUCCEEDED'?'程序已实算；可看中间图、节点文档与完整程序。':'程序未完成；已保存错误、原始程序与部分产物，可让 Agent 修正重试。');return run;
 }finally{working=false;render();}
}
let inspectionAbortController=null;
function cancelInspectionExecution(){
 if(!inspectionAbortController)return false;
 inspectionAbortController.abort();
 status('停止中 · 目前节点结束后停止，不再执行后续节点或工件');
 project.event('inspection_stop_requested');
 return true;
}
installInspectionStopShortcut(cancelInspectionExecution);
let inspectionReadGeneration=0;
async function hydrateInspectionRuns(runs,reference,assertCurrent=()=>{}){
 if(!reference)return runs;
 for(const run of runs)for(const artifact of run.artifacts||[])if(artifact.type==='image'&&artifact.pixelRetention!=='metadata-only'&&!artifact.dataURL&&!artifact.dataUrl){assertCurrent();const loaded=await inspectionRecords.artifact({...reference,runId:run.runId,artifactId:artifact.id});assertCurrent();project.setInspectionArtifactPreview(run.runId,artifact.id,loaded.dataURL);}
 return runs;
}
async function openInspectionUnit(reference){
 const generation=++inspectionReadGeneration,epoch=project.epoch,data=project.data,assertCurrent=()=>{if(generation!==inspectionReadGeneration||project.epoch!==epoch||project.data!==data)throw Error('已切换项目或选择其他工件；旧单件读取未覆盖目前画板。');};
 const saved=await inspectionRecords.read(reference);assertCurrent();const runs=project.restoreInspectionUnit(saved,reference),imageId=saved.record.imageIds?.[0];assertCurrent();if(imageId&&project.imageRecord(imageId)&&project.image?.id!==imageId){await project.selectImage(imageId);assertCurrent();}await hydrateInspectionRuns(runs,reference,assertCurrent);assertCurrent();render();return {...saved,runs};
}
function readPurposeSchemeJob(jobId){const job=projectJobs.get(jobId);if(!job)throw Error('背景任务不存在：'+jobId);const execution=job.result?.execution||null;return {jobId,status:job.status,createdAt:job.createdAt,startedAt:job.startedAt,finishedAt:job.finishedAt,executionId:execution?.id||job.executionId||null,processed:execution?.processed??job.processed??0,total:execution?.total??job.total??null,...(job.progressAt?{progressAt:job.progressAt}:{}),...(job.error?{error:job.error}:{}),...(job.result?{scope:job.result.scope}:{}),next:job.status==='SUCCEEDED'?'用 get_dataset_execution 读取逐件结果':job.status==='FAILED'?'修正错误后重新建立任务':'等待任务完成'};}
function startPurposeSchemeJob(options={}){const jobId=crypto.randomUUID(),controller=new AbortController(),job={jobId,status:'QUEUED',createdAt:new Date().toISOString(),executionId:null,processed:0,total:null,controller};projectJobs.set(jobId,job);const onProgress=options.onProgress;const runOptions={...options,background:true,controller,signal:controller.signal,onProgress:progress=>{job.executionId=progress?.executionId||job.executionId;job.processed=progress?.processed??job.processed;job.total=progress?.total??job.total;job.progressAt=new Date().toISOString();onProgress?.(progress);}};Promise.resolve().then(async()=>{job.status='RUNNING';job.startedAt=new Date().toISOString();try{job.result=await runCompletePurposeScheme(runOptions);job.status='SUCCEEDED';}catch(error){job.error=String(error?.message||error);job.status=error?.name==='AbortError'?'CANCELLED':'FAILED';}finally{job.finishedAt=new Date().toISOString();purposeWorkspaceView?.refresh?.();render();}});return readPurposeSchemeJob(jobId);}
async function runCompletePurposeScheme(options={}){
 const qaPhase=import.meta.env.VITE_INSPECTION_QA==='1'?(name)=>globalThis.AgentCVDesktop?.qaExecutionPhase?.(name):()=>{};qaPhase('handler-start');
 if(working||activeWorkpieceExecution(project))throw Error('目前运算尚未结束');
 if(!isTauri())throw Error('完整方案使用桌面 Python 执行器，请在桌面版执行');
 const navigation={autoAdvance:options.autoAdvance,imageId:project.image?.id,epoch:project.epoch,selectionRevision:project.imageSelection,batch:!Array.isArray(options.units)||options.units.length!==1};
 const controller=options.controller||new AbortController();inspectionAbortController=controller;working=true;render();qaPhase('initial-render-complete');let capture,started=false,releaseNextImage;const before=new Set((project.data.algorithmRuns||[]).map(run=>run.runId));
 try{
  // Routine inspection already saves immutable per-unit records and the exact
  // scheme. Do not serialize/version the entire editing project per image.
  if(!isWorkpiecePlan(project.purposeScheme))capture=await prepareHistoryCapture({label:'完整方案图片集实算',type:'scheme'});
  await installProjectResources(project,invoke);
  let outcome,lastSavedProduct;
  if(isWorkpiecePlan(project.purposeScheme)){
   const sources=(project.data.visualInquiry?.boards||[]).flatMap(b=>b.projectSpaces?.sources||[]),fixed=new Set(Object.values(project.purposeScheme.execution.referenceInputs||{})),targetId=options.units?.[0]?.imageIds?.[0]||project.image?.id,eligible=sources.filter(source=>source.imageIds.some(id=>!fixed.has(id))),matching=eligible.find(source=>source.imageIds.includes(targetId)&&!fixed.has(targetId));if(!options.baselineId&&!options.sourceId&&sources.length&&!eligible.length)throw Error('图像源没有待检图片，请先加入图片；已移出的历史原件不会自动重新加入检测。');if(!options.baselineId&&!options.sourceId&&!matching&&new Set(eligible.map(s=>s.id)).size>1)throw Error('请在待检图像源选择一张图片，或明确指定本次回归的图像源。');const sourceId=options.baselineId?null:options.sourceId||matching?.id||eligible[0]?.id;navigation.sourceId=sourceId;let lastProgress=0;
   options=sourceFilterRunOptions(project,sourceId,options);
   // Ordinary inspection passes only the raster data needed by downstream nodes.
   // Explicit debug capture produces PNGs that the record can reopen.
   const stageCapture=project.data.stageOutputCapture?.enabled===true;
   outcome=await runDatasetScheme(project,async request=>{started=true;if(request.nativePipeline){const nativeResponse=await invoke('execute_native_pipeline',{request:{image:request.nativePipeline.image[0],plan:request.nativePipeline.plan,planFingerprint:request.runtimePlan?.fingerprint||'native-plan',pixelFingerprint:request.nativePipeline.image[0].sourceSha256,inputIdentity:request.sourceBinding?.images?.[0]||{imageId:request.nativePipeline.image[0].id}}});return adaptNativePipelineResponse(nativeResponse,request);}return invoke('execute_cv_algorithm',{request});},{...options,prefetchInputs:true,deferInputPrefetch:()=>yieldForPresentation({signal:controller.signal}),parallelInputVerification:true,executeSession:createNativeSessionExecutor({invoke,Channel,project,deferProcedureTrace:!stageCapture,onStart:(request,{isCurrent})=>{started=true;if(!controller.signal.aborted){if(!releaseNextImage)releaseNextImage=project.prepareSourceNextImage(navigation);if(inquiryView.outputView.mode==='output'){const surface=inquiryView.outputView.surface,input=surface?.input,imageId=request.shared?.workpieceUnit?.imageIds?.[0];void prepareInputDisplay(input,imageId,{hasFrame:surface?.hasFrame,signal:controller.signal,isCurrent:()=>project.epoch===navigation.epoch&&inquiryView.outputView.surface===surface&&inquiryView.outputView.mode==='output'&&isCurrent()}).catch(()=>{});}}},previewMaxDimension:()=>{if(import.meta.env?.VITE_INSPECTION_QA_PREVIEW!=='1'||stageCapture)return null;const renderer=inquiryView.outputView.surface?.renderer;return renderer?fittedPreviewLimit(renderer.commitBounds(),renderer.source,{pixelRatio:globalThis.devicePixelRatio||1,padding:renderer.fitPadding}):null;},previewTarget:()=>inquiryView.outputView.mode==='output'?inquiryView.outputView.target():null}),sourceId,signal:controller.signal,artifactMode:stageCapture?'inline':'inspection',fileBackedInputs:true,nativeCommit:{workspaceRoot:historyLocation.path||sessionRecovery.projectPath,cleanupRuntime:true,mode:stageCapture?'synchronous':'background'},artifactRetention:{...DEFAULT_BATCH_ARTIFACT_RETENTION,mode:stageCapture?'all':'metadata',note:stageCapture?'工程师明确开启阶段渲染图保存；同一 sha256 的实际产物由工程资产层去重。':DEFAULT_BATCH_ARTIFACT_RETENTION.note},saveUnitResult:async (product,{nativeReceipt}={})=>{const receipt=nativeReceipt||await inspectionRecords.save({...product,workspaceRoot:historyLocation.path||sessionRecovery.projectPath,cleanupRuntime:true});if(receipt.status==='PENDING')inspectionArchive.track(receipt);lastSavedProduct=product;return receipt;},onProgress:progress=>{if(performance.now()-lastProgress<150&&progress.status==='RUNNING')return;lastProgress=performance.now();status(`逐件检测 ${progress.processed} / ${progress.total??'—'} · 故障 ${progress.counts.execution.FAULT}`);purposeWorkspaceView?.refresh();options.onProgress?.(progress);}});
   qaPhase('dataset-complete');
   const lastUnit=outcome.execution.units.at(-1),archive=lastUnit?.archive,reference=lastUnit?.recordRef||archive?.reference;
   if(reference&&lastSavedProduct&&project.epoch===navigation.epoch&&(project.imageSelection===navigation.selectionRevision&&(navigation.batch||project.image?.id===navigation.imageId))){
    // These are the exact just-validated, successfully saved products. Reloading
    // all of their images from disk is only needed when browsing old records.
    const imageId=lastSavedProduct.record.imageIds?.[0];
    if(navigation.batch&&imageId&&project.image?.id!==imageId)await project.selectImage(imageId);
    if(project.epoch!==navigation.epoch)throw Error('专案已切换；未采用先前批次的显示结果');
    project.inspectionSelection={executionId:outcome.execution.id,unitId:lastSavedProduct.record.unitId,record:jsonSnapshot(lastSavedProduct.record),runIds:outcome.runs.map(r=>r.runId),recordRef:archive?null:reference,archive};
   }else if(reference&&navigation.batch&&project.imageSelection===navigation.selectionRevision){const saved=await openInspectionUnit(reference);outcome.runs=saved.runs;}
   qaPhase('selection-published');
   await options.onResultReady?.(outcome);qaPhase('result-callback-complete');
   sessionRecovery.schedule();
  }else{
   outcome=await runPurposeScheme(project,request=>{started=true;return invoke('execute_cv_algorithm',{request});});await trialHistory.finish(capture,{runs:outcome.runs,purposeAcceptance:outcome.acceptance});
  }
  qaPhase('navigation-start');
  if(outcome.execution&&!navigation.batch)outcome.navigation=await project.advanceSourceAfterExecution(outcome.execution,navigation);
  qaPhase('navigation-complete');
  return outcome;
 }catch(error){
  if(capture&&started){const runs=(capture.projectData.algorithmRuns||[]).filter(run=>!before.has(run.runId));await trialHistory.finish(capture,{runs,purposeAcceptance:null,error});}
  throw error;
 }finally{releaseNextImage?.();if(inspectionAbortController===controller)inspectionAbortController=null;working=false;qaPhase('final-render-start');render();qaPhase('final-render-complete');}
}

async function runEdgeTrial(args,{stayOnBoard=false}={}){
 if(pipelineMode())throw Error('目前显示算子图；四侧试跑需要目前已建立的四侧量测方案');
 if(working)throw Error('目前运算尚未结束');
 working=true;render();let result;
 try{edgeHistoryTicket={};result=await trialEdgeSearch(project,args);if(edgeHistoryTicket.capture)await trialHistory.finish(edgeHistoryTicket.capture,{imageResults:[{imageId:edgeHistoryTicket.imageId,fields:{result:edgeHistoryTicket.result}}],runId:edgeHistoryTicket.result.run_id});}catch(error){if(edgeHistoryTicket.capture)await trialHistory.finish(edgeHistoryTicket.capture,{imageResults:[{imageId:edgeHistoryTicket.imageId,fields:{result:edgeHistoryTicket.result}}],runId:edgeHistoryTicket.result.run_id,error});throw error;}finally{edgeHistoryTicket=null;working=false;render();}
 if(args.imageId&&project.image?.id!==args.imageId)await project.selectImage(args.imageId);
 const targetId=result.after?.targets?.[0]?.id;
 if(!stayOnBoard)await setInspectionView({target_id:targetId,figure_id:'overview'});
 status('已实算内／外侧搜寻试跑；保留原人工锚点与候选，请核对图像与拒判原因。');
 return result;
}
async function setInspectionView({target_id,side='left',section,figure_id}={}){
 if(!wf().recipe||pipelineMode())throw Error('目前不是四侧量测方案；请先核对目前方案类型');
 if(target_id&&!wf().recipe.targets.some(t=>t.id===target_id))throw Error('请指定目前量测方案中的有效对象');
 if(!['top','bottom','left','right'].includes(side))throw Error('不支持的找线侧别');
 if(section&&!['tool','parameters','boundary'].includes(section))throw Error('不支持的依据分类');
 if(figure_id&&!['overview','candidates','coverage','comparison','scan-order'].includes(figure_id))throw Error('不支持的找线图像');
 await go(6);planView.stepId='edges';if(target_id)planView.targetId=target_id;render();
 if(section||figure_id){const mappedSection=section==='boundary'?'limits':section||'evidence';planView.explanation.open('edges',{side,section:mappedSection,figureId:figure_id});}
 if(!section&&!figure_id)planView.open('step');
 const displayed=section||figure_id?planView.explanation.snapshot():null;
 return {page,toolId:'edges',targetId:planView.targetId,imageId:project.image?.id,side,section:displayed?.section||null,figureId:displayed?.figureId||null,recipeRevision:wf().recipe.revision,runId:project.image?.result?.run_id||null};
}
function defaultAlgorithmPresentation(run){
 const components=(run.artifacts||[]).filter(a=>a.type==='image'&&/^(data:image\/(png|jpeg|webp);base64,)/.test(a.dataUrl||a.dataURL||'')).map((a,i)=>({id:'image-'+i,kind:'image',title:a.name||a.id,source:{artifactId:a.id}}));
 const fields=[];function scan(value,path='',depth=0){if(fields.length>=8||depth>2)return;if(typeof value==='number'&&Number.isFinite(value)){fields.push({label:path||'结果',path});}else if(value&&typeof value==='object'&&!Array.isArray(value))for(const [key,item]of Object.entries(value)){if(['boundaryChecks','measurementOutputs'].includes(key))continue;scan(item,path?path+'.'+key:key,depth+1);}}
 scan(run.result);if(fields.length)components.push({id:'values',kind:'metrics',title:'本轮实算数值',source:{},fields});
 if(!components.length)components.push({id:'execution',kind:'data',title:run.status==='SUCCEEDED'?'完整实算结果':'本次执行失败记录',source:run.result!==undefined?{}:{scope:'run',path:run.error?'error':'status'}});
 return {title:run.title,imageId:run.sourceBinding.images[0].imageId,layout:'focus',components:components.slice(0,32)};
}
function currentAlgorithmPresentation({presentation_id}={}){if(!presentation_id&&!project.data.activeAlgorithmPresentationId)return null;const model=readAlgorithmPresentation(project,{presentation_id});const visible=[6,7].includes(page)&&presentationView.visible&&presentationView.host?.isConnected&&model.id===presentationView.model?.id&&!document.querySelector('dialog[open]');return {...model,page,pageCurrent:!!visible,viewVisible:!!visible,measurement:compactProgramMeasurement(readCurrentAlgorithmOutput(project)),explanation:algorithmView.dialog?.open?algorithmView.snapshot():null,renderReceipt:model.renderReceipt?{...model.renderReceipt,validForCurrentView:model.renderReceipt.validForCurrentView&&!!visible}:null};}
async function showAlgorithmPresentation(model,{component_id}={}){planView.close?.();planView.explanation?.close?.();pipelineView.closeEvidence?.();pipelineView.dialog?.close();algorithmView.close();inquiryView.unembed();inquiryView.close();project.data.activeAlgorithmPresentationId=model.id;if(model.imageId!==project.image?.id)await project.selectImage(model.imageId);if(component_id)presentationView.selectedId=component_id;await go(6);if(component_id){presentationView.selectedId=component_id;render();}await presentationView.settled();return currentAlgorithmPresentation();}
async function setAlgorithmPresentationView({presentation_id,component_id,layout,section}={}){const current=readAlgorithmPresentation(project,{presentation_id});if(component_id&&!current.components.some(c=>c.id===component_id))throw Error('请指定视图已宣告的元件 ID');let model=current;if(layout){model=proposeAlgorithmPresentation(project,{run_id:current.runId,presentation_json:JSON.stringify({title:current.title,imageId:current.imageId,...(current.outputId?{outputId:current.outputId}:{}),layout,components:current.components})});}await showAlgorithmPresentation(model,{component_id});if(section){await algorithmView.open(readAlgorithmRun(project,model.runId),{section});return {...currentAlgorithmPresentation(),explanation:algorithmView.snapshot()};}return currentAlgorithmPresentation();}
async function adoptProgramOutput({run_id,output_id}){const result=adoptAlgorithmOutput(project,{runId:run_id,outputId:output_id});let model;try{model=readAlgorithmPresentation(project);}catch{}if(model?.runId===run_id)await showAlgorithmPresentation(model);else{const run=readAlgorithmRun(project,run_id),display=defaultAlgorithmPresentation(run);if(display){display.outputId=output_id;await showAlgorithmPresentation(proposeAlgorithmPresentation(project,{run_id,presentation_json:JSON.stringify(display)}));}}return {evaluation:compactProgramMeasurement(result),presentation:currentAlgorithmPresentation()};}
async function rerunActiveAlgorithm({stayOnBoard=false}={}){
 const current=readAlgorithmPresentation(project),run=readAlgorithmRun(project,current.runId),adopted=project.image?.algorithmMeasurement,inputIds=run.sourceBinding.images.map(image=>image.imageId);
 if(inputIds.length!==1||inputIds[0]!==project.image?.id)throw Error('此程序有多图输入；请由 Agent 明确指定输入并重跑，不能猜测图片对应');
 const context=algorithmContext(project,{imageIds:inputIds}),justification=structuredClone(run.justification);justification.meta={...justification.meta,sourceFingerprint:context.sourceFingerprint};
 const nextRun=await runAlgorithmProgram({mode:'draft',title:run.title,code:run.code,parameters_json:JSON.stringify(run.parameters),image_ids:inputIds,source:context.source,expected_outputs:run.expectedOutputs,justification},{stayOnBoard});
 if(nextRun.status==='SUCCEEDED'&&adopted?.runId===run.runId)adoptAlgorithmOutput(project,{runId:nextRun.runId,outputId:adopted.outputId});
 let declaration={title:current.title,imageId:current.imageId,...(current.outputId?{outputId:current.outputId}:{}),layout:current.layout,components:current.components},model;
 try{if(nextRun.status!=='SUCCEEDED')declaration=defaultAlgorithmPresentation(nextRun);model=proposeAlgorithmPresentation(project,{run_id:nextRun.runId,presentation_json:JSON.stringify(declaration)});}
 catch{model=proposeAlgorithmPresentation(project,{run_id:nextRun.runId,presentation_json:JSON.stringify(defaultAlgorithmPresentation(nextRun))});}
 // Update the active result before returning to the source canvas, including failures.
 if(!stayOnBoard)await showAlgorithmPresentation(model);
 return {runId:nextRun.runId,status:nextRun.status,measurement:compactProgramMeasurement(readCurrentAlgorithmOutput(project)),...(stayOnBoard?{presentation:{id:model.id,runId:model.runId}}:{presentation:currentAlgorithmPresentation()})};
}
function compactProgramMeasurement(result){if(!result)return null;const {edges,justification,sourceBinding,...rest}=result;return {...rest,edges:edges?Object.fromEntries(Object.entries(edges).map(([side,e])=>[side,{status:e.status,checks:e.checks,metrics:e.metrics,selected:e.selected?{id:e.selected.id,geometry:e.selected.geometry}:null}])):undefined};}
function renderAlgorithmWorkspace(){const model=readAlgorithmPresentation(project,{include_data:true}),container=el('section');model.outputs=algorithmOutputSummaries(project,model.runId);$('boardArea').append(container);presentationView.render(container,model,{working,validation:page===7});}
function renderPipelineWorkspace(){
 const container=el('section',undefined,'pipeline-host');$('boardArea').append(container);
 if(inquiryView.embedded||!wf().pipelinePlan?.nodes?.length){
  container.classList.add('intent-canvas-host');inquiryView.embed(container);
  if(!working&&!inquiryView.restoring&&(!inquiryView.opened||inquiryView.workflowImageId!==project.image?.id)&&!(inquiryView.workflowPending?.imageId===project.image?.id&&inquiryView.workflowPending?.epoch===project.epoch)){
   const request={imageId:project.image?.id,epoch:project.epoch,token:++intentCanvasToken};inquiryView.workflowPending=request;
   queueMicrotask(()=>guard(async()=>{
    try{
     if(request.token!==intentCanvasToken||request.epoch!==project.epoch||page!==6||!container.isConnected)return;
     const image=project.image;if(!image)return;
     const reference=await visualSources.resolve(visualSources.originalEntry(image).id);
     if(request.token!==intentCanvasToken||request.epoch!==project.epoch||page!==6||image.id!==project.image?.id)return;
     const existing=project.ensureInquiry().boards.find(b=>b.items.some(i=>project.ensureInquiry().assets.some(a=>a.id===i.assetId&&a.source?.imageId===image.id)));
     inquiryView.workflowImageId=image.id;
     if(existing)await inquiryView.open({boardId:existing.id});else{const b=project.createInquiryBoard({title:image.name+' · 检测意图'});await inquiryView.open({boardId:b.id,reference});}
    }finally{if(inquiryView.workflowPending===request)inquiryView.workflowPending=null;}
   }));
  }
 }else{pipelineView.render(container,{working});}
}
const toolHelp=new ToolHelp({context:id=>toolReferenceContext(id),onAsk:quoteTool,openExternal:url=>guard(()=>isTauri()?invoke('open_auth_url',{url}):window.open(url,'_blank','noopener'))});
const imageStrip=new ImageStrip($('imageStrip'),{select:id=>guard(()=>selectImage(id)),edit:id=>editMetadata(id,activeCheckId)});
const foregroundView=new ForegroundView({project,quote:quoteTool,analyse:parameters=>project.suggestForeground(project.image?.id,parameters),onError:status,help:id=>toolHelp.open(id),onApply:applyForeground});
const visualSources=new VisualImageSources({project,board,pipelineView,planView,foregroundView,algorithmView});
let intentCanvasToken=0,intentChatExpanded=true;
const inquiryView=new VisualInquiryView({project,onReadInspectionUnit:ref=>inspectionRecords.read(ref),onReadInspectionArtifact:ref=>inspectionRecords.artifact(ref),onBrowseInspectionUnit:ref=>openInspectionUnit(ref),onLoadDecisionEvidence:args=>loadSourceDecisionEvidence(project,args,isTauri()?inspectionRecords:null),onLoadOutputRecord:(model,guard)=>restoreCurrentOutputRecord(project,model,inspectionRecords,guard),onRunInspection:options=>runCompletePurposeScheme(options),onSaveConsultation:persistCanvasConsultation,onCancelExecution:cancelInspectionExecution,onLoadOutputImage:(model,artifact,guard)=>loadCurrentOutputImage(project,model,artifact,inspectionRecords,guard),onForegroundEvidence:openForegroundEvidence,onImageManager:sourceId=>imageManager.open(sourceId),onImportImages:importImages,onImportReferences:importReferences,onConfigureSource:(sourceId,boardId)=>configureCanvasSource({sourceId,boardId}),onEditImage:id=>editMetadata(id),onAsk:quoteVisual,onCommand:async text=>{if(await agent.command(text))return true;if(!agent.connected||!agent.model){openAgentSettings();status('输入已保留，请先连接 Agent 并选择可用模型');return true}await agent.send(text);return true;},onCommandSuggestions:()=>commandSuggestionEntries(),onRenderMessage:message=>renderAgentMessage(message,{sourceMessageAt:message.at}),onRenderActivity:message=>renderAgentActivity(message,{compact:true}),onRenderAttachments:message=>visualAgent.renderAttachments(message),onOpenAlgorithmRecord:async({runId,artifactId})=>{const run=readAlgorithmRun(project,runId);if(artifactId&&!run.artifacts.some(a=>a.id===artifactId))throw Error('此图绑定的产物不存在，未改开其他产物');if(await algorithmView.open(run,{artifactId:artifactId||undefined}))algorithmView.showDrawer('code');},onToggleChat:()=>{intentChatExpanded=!intentChatExpanded;render();const button=document.querySelector('.inquiry-collapse[data-icon="ask"]');if(button){const label=intentChatExpanded?'隐藏右侧 Agent 对话':'显示右侧 Agent 对话';button.title=label;button.setAttribute('aria-label',label);button.setAttribute('aria-pressed',String(intentChatExpanded));}},onError:status,collectImages:()=>visualSources.collectImages(),resolveImage:async id=>{if(id.startsWith('asset:')){const asset=project.ensureInquiry().assets.find(a=>a.id===id.slice(6));if(!asset)throw Error('引用图片不存在');return asset}return visualSources.resolve(id)}});
const imageManager=new ImageManagerView(project,{refresh:()=>inquiryView.render(),notify:status});
const visualAgent=new VisualAgentController({project,view:inquiryView,sources:visualSources,onError:status,onCollectAsset:asset=>assetLibraryView.collect(asset),onNavigate:async source=>{inquiryView.close();if(source.imageId&&project.data.images.some(i=>i.id===source.imageId)){project.selectImage(source.imageId);if(source.nodeId&&source.runId===project.image?.pipelineResult?.runId)await setPipelineView({image_id:source.imageId,node_id:source.nodeId});else await go(1)}else status('来源原图已移除；聊天仍保留当时的图片快照')}});
installVisualInquiryEntry({sources:visualSources,view:inquiryView,onError:status,roiAvailable:()=>[3,4].includes(page)&&!working});
$('openVisualInquiry').onclick=()=>guard(()=>inquiryView.open());
$('openVisualInquiry').remove();
const projectToolbar=el('header',undefined,'project-topbar'),projectCommands=document.querySelector('.header-actions');projectToolbar.setAttribute('aria-label','项目工具列');projectToolbar.append(document.querySelector('.brand'),projectCommands);$('desktop').prepend(projectToolbar);const openLibrary=iconButton(btn('',()=>assetLibraryView.open()),'images','图像资产库');openLibrary.id='openVisualAssetLibrary';projectCommands.append(openLibrary);
const projectRail=mountProjectRail({view:inquiryView,toolbar:projectToolbar,commands:projectCommands});
installImageMentions($('chatInput'),inquiryView);
const railToggle=iconButton(btn('',()=>toggleFlowRail()),'previous','收起流程图'),railHandle=iconButton(btn('',()=>toggleFlowRail()),'next','展开流程图');railToggle.id='flowRailToggle';railHandle.id='flowRailHandle';document.body.append(railToggle,railHandle);
const agentPanelNode=document.querySelector('.agent-panel');if(agentPanelNode){const resizer=el('div',undefined,'agent-panel-resizer');resizer.setAttribute('role','separator');resizer.setAttribute('aria-orientation','vertical');resizer.setAttribute('aria-label','调整右侧 Agent 对话栏宽度');resizer.title='拖曳调整对话栏宽度（双击还原默认）';resizer.ondblclick=()=>{document.documentElement.style.setProperty('--agent-panel-width','340px');inquiryView.paint();};resizer.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();resizer.setPointerCapture?.(e.pointerId);resizer.classList.add('is-resizing');resizer.onpointermove=ev=>{const w=Math.max(280,Math.min(Math.min(620,Math.floor(window.innerWidth*.46)),Math.round(window.innerWidth-ev.clientX)));document.documentElement.style.setProperty('--agent-panel-width',w+'px');inquiryView.paint();};resizer.onpointerup=resizer.onpointercancel=()=>{resizer.classList.remove('is-resizing');resizer.onpointermove=null;};};agentPanelNode.prepend(resizer);}
function toggleFlowRail(value){const collapsed=value??!document.body.classList.contains('flow-rail-collapsed');document.body.classList.toggle('flow-rail-collapsed',collapsed);iconButton(railToggle,collapsed?'next':'previous',collapsed?'展开流程图':'收起流程图');railToggle.title=collapsed?'展开流程图':'收起流程图';railToggle.setAttribute('aria-expanded',String(!collapsed));window.dispatchEvent(new Event('agentcv-workspace-view-changed'));}

for(const [kind,label,key]of [['line','找直线','F'],['circle','找圆','C']]){const control=iconButton(btn('',async()=>{const reference=await visualSources.fromElement(board.el);if(!reference)throw Error('请先导入图片');await inquiryView.open({reference});inquiryView.setTool('find-'+kind)}),'find-'+kind,label+'：开启实算画板');control.id='findGeometry'+kind;$('canvasTools').append(control)}
async function sendVisualInPlace(payload){
 if(agent.busy)throw Error('Agent 正在处理上一个问题，请等候或停止后再发送。');
 if(!agent.connected||!agent.model){openAgentSettings();throw Error('请先连接 Agent 并选择模型；问题与标记已保留。');}
 quotedToolReference={...payload.reference,epoch:project.epoch};
 const start=project.data.chat.length,epoch=project.epoch,threadId=payload.threadId||payload.visual?.conversation?.threadId,turnId=payload.turnId||payload.visual?.conversation?.turnId;
 const messages=()=>project.data.chat.slice(start).filter(m=>(!threadId||m.canvasThreadId===threadId)&&(!turnId||m.canvasTurnId===turnId)).map(m=>JSON.parse(JSON.stringify(m)));
 try{const visual={...payload.visual,contextTurns:payload.contextTurns||payload.visual?.contextTurns,conversation:payload.visual?.conversation||{threadId,turnId,parentThreadId:payload.parentThreadId}};await agent.send(payload.text,null,visual);const runtimeTurn=agent.turn;while(agent.busy&&agent.turn===runtimeTurn&&project.epoch===epoch)await new Promise(resolve=>setTimeout(resolve,60));if(project.epoch!==epoch)throw Error('项目已切换；原问题保留在原项目');if(agent.lastTurnError&&(agent.lastTurnError.runtimeTurnId===runtimeTurn||turnId&&agent.lastTurnError.turnId===turnId&&agent.lastTurnError.threadId===threadId)){const error=Error(agent.lastTurnError.message);error.runtimeSession=agent.lastRuntimeSession;throw error;}return {messages:messages(),chatStart:start,chatEnd:project.data.chat.length,runtimeSession:agent.lastRuntimeSession};}catch(error){error.messages=messages();throw error;}finally{quotedToolReference=null;renderChat();}
}
function quoteMainAgent({text,reference,role},message){
 const routedRole=detectRoleFromReference(reference,role);
 if(routedRole&&roleEnabledInDom())switchAgentRole(routedRole,{force:true});
 message=message||`问题已填入 ${roleDescriptor(activeAgentRole)?.nickname||'Agent'}，确认后按发送。`;
 quotedToolReference=reference?{...structuredClone(reference),epoch:project.epoch}:null;
 const input=$('chatInput');
 // Replacing a suggested question must not discard the user's own draft.
 if(!input.value.trim()||input.value===roleQuotedTexts[activeAgentRole])input.value=text||'';
 roleDrafts[activeAgentRole]=input.value;
 roleQuotedTexts[activeAgentRole]=text||'';
 inquiryView.hideMenu();inquiryView.programFlow.map?.collapse();
 inquiryView.outputView.surface?.renderer.restoreMaximize();inquiryView.outputView.surface?.input.restore();inquiryView.projectCards.restorePreviews();
 intentChatExpanded=true;render();input.focus();status(message);
}
function quoteVisual({text,reference}){quoteMainAgent({text,reference},reference.kind==='program_flow'?`已引用${reference.scope==='node'?'此节点':'整个流程'}与完整流程结构；确认问题后传送`:`已引用 ${reference.snapshot.items.length} 张图与当时标注；确认问题后传送`)}
function quoteSheet({text,reference}){quoteMainAgent({text,reference},`已引用「${reference.title}」${reference.selection?'的选取范围':'的完整表格'}；可补充问题后传送`)}
function toolReferenceContext(id){if(['template','locate','edges','measure','decide'].includes(id)){const p=planView.model();return {scope:'目前执行方案的只读快照',imageId:project.image?.id,inputSha256:project.image?.sha256,toolId:id,recipeRevision:p.binding?.revision,recipeStatus:p.status,pending:p.current.status!=='CURRENT',matching:p.matching.map(({review,...m})=>({...m,review:review?{status:review.status,note:review.note}:null})),measurement:p.measurement,step:p.steps.find(s=>s.id===id),visualEvidence:planView.explanation.dialog.open&&planView.explanation.toolId===id?planView.explanation.snapshot():null}}return foregroundView.snapshot()}
function currentToolReference(){if(!quotedToolReference)return null;if(['visual_inquiry','chat_sheet','program_flow'].includes(quotedToolReference.kind)){if(quotedToolReference.epoch!==project.epoch){quotedToolReference=null;return null}const {epoch,...reference}=quotedToolReference;return reference}const c=quotedToolReference.context;if(quotedToolReference.epoch!==project.epoch||c&&c.imageId!==project.image?.id||c&&c.inputSha256!==project.image?.sha256||quotedToolReference.kind==='pipeline_evidence'&&(!project.isPipelineResultCurrent()||c.runId!==project.image?.pipelineResult?.runId||c.pipelineId!==wf().pipelinePlan?.id||c.pipelineRevision!==wf().pipelinePlan?.revision)){quotedToolReference=null;status('引用的图片已改变，已移除旧参数；提问文字保留。');return null}const {epoch,...reference}=quotedToolReference;return reference}
function quoteTool({text,reference}){quoteMainAgent({text,reference},'已引用工具说明及当时的参数快照，可修改问题后传送给 Agent')}
function applyForeground({analysis,candidate,imageId,inputSha256,epoch}){if(working||project.epoch!==epoch||project.image?.id!==imageId||project.image.sha256!==inputSha256)throw Error('图片已改变或正在运算，请重新核对');const original=analysis.candidates.find(c=>c.id===candidate.id);if(!original||analysis.trace?.binding?.inputSha256!==inputSha256)throw Error('候选与原图不匹配');const {runId,computedAt}=analysis.trace.binding;foregroundAnalysis={imageId,epoch,inputSha256,runId,computedAt,result:analysis};const c={...original,source:'local_foreground',imageId,inputSha256,epoch,targetId:wf().workpiece.id,runId,computedAt,parameters:analysis.parameters};foregroundCache.put(foregroundBinding(imageId,wf().workpiece.id,analysis.parameters),{analysis:foregroundAnalysis,suggestions:[c],selectedId:c.id,visible:false});project.setRegion(wf().workpiece.id,c.points,imageId,candidateSource(c));board.suggestions=[];board.suggestedId=null;selectedTargetId=wf().workpiece.id;status('工件范围与参数已保存；依赖此范围的方案需重新验证');render()}
const errorMessage=error=>typeof error==='string'?error:error?.message||String(error);
async function guard(fn){try{return await fn()}catch(e){const message=errorMessage(e);status(message);console.error(message)}}
const wf=()=>project.workflow,check=()=>wf().checks.find(c=>c.id===activeCheckId),profile=()=>wf().profiles.find(p=>p.id===project.image?.profileId),target=id=>project.getTarget(id),num=id=>$(id).value.trim()===''?null:Number($(id).value),relationNames={contains:'包含',mounted_on:'装配于',relative_to:'以此为基准',adjacent_to:'相邻'};
function ensureProfile(){if(project.image&&!wf().profiles.length)project.setProfile({name:'成像配置 1',width:project.image.width,height:project.image.height});for(const image of project.data.images)if(!image.profileId&&wf().profiles.length===1)image.profileId=wf().profiles[0].id}
function canEnter(n){if([6,7].includes(n)&&project.image&&(n===6||wf().pipelinePlan||project.data.activeAlgorithmPresentationId))return '';if(n>1&&!project.data.images.length)return '先导入图片';if(n>3&&!Object.keys(wf().workpiece.regions).length)return '先确认至少一张图中的工件范围';if(n>5&&!wf().checks.length)return '先建立至少一个检查项';if(n>6&&wf().recipe?.status!=='READY')return '先生成目前版本的检测方案';return ''}
async function go(n){if(working)throw Error('请等目前操作完成');page=6;history.replaceState(null,'','#canvas');render();}

function pager(index,total,update){const n=el('div',undefined,'pager'),last=Math.max(0,total-1);n.append(btn('‹',()=>{update(Math.max(0,index-1));render()}),el('span',`${Math.min(index,last)+1} / ${Math.max(1,total)}`),btn('›',()=>{update(Math.min(last,index+1));render()}));return n}
function dataLine(name,value){const n=el('div',undefined,'data-line');n.append(el('span',name),el('strong',value));return n}
function section(title,...children){const s=el('div',undefined,'panel-section');if(title)s.append(el('h3',title));s.append(...children);return s}
function textInput(label,value,onchange){const l=el('label',label),i=el('input');i.value=value||'';i.maxLength=120;i.onchange=()=>guard(()=>onchange(i.value));l.append(i);return l}
function projectCanvasHome(){const hadHome=project.data.visualInquiry?.boards.some(b=>b.projectSpaces),dirty=project.dirty,board=project.ensureProjectCanvas();if(!hadHome&&!dirty&&!project.data.images.length&&!wf().references.length)project.dirty=false;return {board,source:board.projectSpaces.sources[0],reference:board.projectSpaces.references[0]};}
const sourcePanelOpen=()=>!!document.querySelector('.flow-source-panel[open]');
const executionViewUpdates=createExecutionViewScheduler(()=>{
 if(!working||!inspectionAbortController)return;
 if(sourcePanelOpen()){inquiryView.outputView.refresh();return;}
 const start=performance.now();purposeWorkspaceView?.refreshProgress();projectRail.sync();
 if(inquiryView.outputView.mode==='output')inquiryView.render();
 else{if(inquiryView.syncingLiveOutputs)return;inquiryView.syncingLiveOutputs=true;try{project.syncInquiryLiveOutputs?.(inquiryView.boardId);}finally{inquiryView.syncingLiveOutputs=false;}inquiryView.programFlow.sync();inquiryView.paint();}
 const entry=project.data.datasetExecutions?.at(-1);if(entry){const t=entry.viewTiming||{updates:0,totalMs:0,maxMs:0,scope:'UI refresh wall time, may overlap native execution; do not add to unit time'};const ms=performance.now()-start;t.updates++;t.totalMs+=ms;t.maxMs=Math.max(t.maxMs,ms);entry.viewTiming=t;}
},{intervalMs:150});
const requestExecutionViewUpdate=createCompletionViewUpdates(executionViewUpdates,()=>completedWorkpiece(project));
// Both app and canvas subscribe to project changes. Route both through the same
// scheduler, otherwise the canvas subscription rebuilds the DOM on every node.
inquiryView.onExecutionUpdate=()=>{if(sourcePanelOpen()){if(working&&inspectionAbortController)requestExecutionViewUpdate();else inquiryView.outputView.refresh();return true;}if(!working||!inspectionAbortController)return false;requestExecutionViewUpdate();return true;};
let mainOntologyHubState={expandedConsultations:false};
function ensureMainOntologyHub(){
 let host=$('mainOntologyHub');if(host)return host;
 const workArea=document.querySelector('.work-area'),stageBody=$('stageBody');if(!workArea||!stageBody)return null;
 host=document.createElement('section');host.id='mainOntologyHub';host.className='main-ontology-hub';host.setAttribute('aria-label','项目本体与待咨询');host.hidden=true;
 workArea.insertBefore(host,stageBody);return host;
}
function openUnderstandingPanel(){
 if(!(inquiryView.projectCards.projectPanel?.isConnected&&inquiryView.projectCards.projectPanel.dataset.kind==='understanding')){
  inquiryView.projectCards.openProjectPanel('understanding');
 }else{
  inquiryView.projectCards.understandingViewState.tab='document';
  inquiryView.projectCards.understandingViewState.editing=false;
  inquiryView.projectCards.projectPanelSignature=null;
  inquiryView.projectCards.refreshProjectPanel();
 }
 inquiryView.projectCards.projectPanel?.focus?.({preventScroll:true});
}
function updateMainOntologyHub(visible){
 const host=ensureMainOntologyHub();if(!host)return;
 renderMainOntologyHub({
  host,
  project,
  view:inquiryView,
  visible,
  state:mainOntologyHubState,
  onOpenUnderstanding:()=>guard(()=>openUnderstandingPanel()),
  onConfirmUnderstanding:proposalId=>guard(()=>{project.confirmUnderstanding(proposalId);render();status('已确认并更新项目本体（共同理解）');}),
  onOpenConsultation:()=>guard(()=>{
   if(!(inquiryView.projectCards.projectPanel?.isConnected&&inquiryView.projectCards.projectPanel.dataset.kind==='consultation'))inquiryView.projectCards.openProjectPanel('consultation');
  }),
  onAnswerConsultation:(space,q)=>guard(()=>inquiryView.projectCards.answerQuestion(space,q)),
  onApplyTiming:(space,q)=>guard(()=>inquiryView.projectCards.saveTimingAnswer(space,q)),
  onSendConsultationToAgent:(space,q)=>guard(()=>{if(roleEnabledInDom())switchAgentRole('ontology',{force:true});return inquiryView.sendCanvasConsultation(space,{answer:q.answer})}),
  onDiscussTopic:prompt=>guard(()=>{if(roleEnabledInDom())switchAgentRole('ontology',{force:true});return discussUnderstanding(inquiryView,prompt)}),
  onOpenSchemeDialog:()=>guard(()=>purposeWorkspaceView?.open()),
  onAdoptScheme:proposalId=>guard(()=>{const res=project.adoptPurposeSchemeProposal(proposalId);render();status(`已采用候选方案（指纹 ${res.schemeFingerprint?.slice(0,12)||'已更新'}）`);})
 });
}
function render(){
 if(sessionBooting){
  let notice=document.getElementById('sessionRestoreNotice');
  if(!notice){notice=document.createElement('div');notice.id='sessionRestoreNotice';notice.setAttribute('role','status');notice.textContent='正在恢复上次工作阶段…';document.body.append(notice);}
  return;
 }
 // Operation controls must settle even when a modal or the progress scheduler
 // deliberately suppresses the expensive canvas redraw.
 purposeWorkspaceView?.refreshControls();
 if(sourcePanelOpen()){executionViewUpdates.cancel();inquiryView.outputView.refresh();return;}
 // Intermediate progress is coalesced; each newly completed unit bypasses
 // that delay so its decoded pair can be presented before the next result.
 if(working&&inspectionAbortController&&inquiryView.opened&&inquiryView.panel?.isConnected){requestExecutionViewUpdate();return;}
 executionViewUpdates.cancel();
 purposeWorkspaceView?.refresh();
 if(!project.workflow||inquiryView.migratingArtifactGroups){updateMainOntologyHub(false);return;}
 if(inquiryView.isQuestionEditing()&&!working&&!project.loading){inquiryView.pendingQuestionRender=true;renderChat();return;}
 page=6;captureForegroundSelection();restoreForegroundPreview();document.body.classList.add('project-canvas-mode');document.body.classList.toggle('intent-chat-collapsed',!intentChatExpanded);
 $('projectName').textContent=openedProjectTitle||wf().workpiece.name||'新的视觉项目';$('steps').replaceChildren();$('steps').hidden=true;
 $('agentContext').textContent='目前：'+(inquiryView.board()?.title||'项目画板');
 for(const id of ['stagePanel','board','emptyPage','canvasTools','zoomTools','boardBadge'])$(id).hidden=true;
 $('pageContent').replaceChildren();$('stageBody').classList.remove('split');$('stageBody').classList.add('pipeline-stage');presentationView.hide();
 const home=projectCanvasHome(),firstCanvas=!inquiryView.opened||!inquiryView.board();
 if(!inquiryView.opened||!inquiryView.board()||inquiryView.historicalSnapshot){inquiryView.historicalSnapshot=null;inquiryView.boardId=home.board.id;inquiryView.opened=true;inquiryView.hasOpened=true;}
 let container=$('boardArea').querySelector('.project-canvas-host');if(!container){container=el('section',undefined,'pipeline-host intent-canvas-host project-canvas-host');$('boardArea').append(container);}
 inquiryView.embed(container);inquiryView.panel.hidden=false;if(firstCanvas)requestAnimationFrame(()=>inquiryView.fit());
 imageStrip.render({images:[],activeId:null,disabled:working,visible:false});$('next').hidden=true;$('back').hidden=true;
 renderChat();updateMainOntologyHub(true);for(const id of ['newProject','openProject','saveProject','exportProject'])$(id).disabled=working;
}

function renderAcquisition(){if(!project.image)return;const p=profile(),scale=project.scale(),box=$('stagePanel');box.append(section('此图成像配置',dataLine('图片',`${project.image.width} × ${project.image.height}`),dataLine('像元尺寸',p?.pixelSizeUm?`${p.pixelSizeUm} μm`:'未知'),dataLine('有效倍率',p?.magnification?`${p.magnification} ×`:'未知'),dataLine('尺度状态',scale.status==='VALID'?'实测标定有效':scale.status==='THEORETICAL'?'只有理论比例':'未标定'),btn('编辑像元、倍率与标定',()=>openProfile()),btn('新增另一组配置',()=>openProfile(true))));box.append(section('尺寸依据',el('p',scale.status==='VALID'?`${scale.mmPerPixelX.toPrecision(6)} × ${scale.mmPerPixelY.toPrecision(6)} mm/px`:scale.reason),btn('在图上画已知长度',()=>board.setMode('calibrate'))));box.append(section('要检测什么？',el('p','到意图画板圈选对象、标记关系，直接说明想确认的问题。'),btn('在画板表达检测需求 →',()=>go(6),'primary')));box.append(el('div',undefined,'spacer'));const bar=el('div',undefined,'content-bar');bar.append(btn('＋ 导入图片',()=>importImages(false)),btn('＋ 图片文件夹',()=>importImages(true)),el('p','点图片选取；✎ 可改名、关联配置。'));$('pageContent').append(bar)}
function referenceStatus(r){const s=r.status||r.parseStatus||'';if(r.extractedText||r.text)return '已解析文字';if(r.mime?.startsWith('image/')||s==='image')return '图片可预览，尚未传给模型';if(s==='metadata')return '仅元数据，未理解几何';return '原件已保存，内容未解析'}
function renderReferences(){const view=el('div',undefined,'reference-view'),all=wf().references;referencePage=Math.min(referencePage,Math.max(0,Math.ceil(all.length/4)-1));if(!all.length){const empty=el('div',undefined,'reference-empty');empty.append(el('span','▱','large-icon'),el('h2','把已知资料交给 Agent'),el('p','介绍、文字、参考照片、工程图或 3D 原件。没有资料也可以继续。'),btn('＋ 导入工件参考资料',importReferences,'primary'));view.append(empty)}else{const grid=el('div',undefined,'reference-grid');for(const r of all.slice(referencePage*4,referencePage*4+4)){const card=el('article',undefined,'reference-card');card.append(el('h3',r.name),el('span',referenceStatus(r),'badge'),el('p',r.association==='CONFIRMED'?'已确认适用于目前工件版本':'来源已保留，适用关系未确认'),btn('查看与关联',()=>showReference(r.id)));grid.append(card)}view.append(grid)}$('boardArea').append(view);const bar=el('div',undefined,'content-bar');bar.append(btn('＋ 导入资料',importReferences),el('p','只有实际可读的文字会进入 Agent 上下文；未解析资料不宣称已理解。'));if(all.length)bar.append(pager(referencePage,Math.ceil(all.length/4),x=>referencePage=x));$('pageContent').append(bar)}
function foregroundBinding(imageId=project.image?.id,targetId=wf().workpiece.id,parameters){const image=project.data.images.find(i=>i.id===imageId);if(!image||!project.getTarget(targetId))return null;return {imageId,epoch:project.epoch,inputSha256:image.sha256,width:image.width,height:image.height,targetId,raster:project.pixels.get(imageId),parameters:foregroundParameters(parameters??wf().workpiece.regionSources?.[imageId]?.parameters??{})}}
function foregroundBindingCurrent(binding){if(!binding||binding.epoch!==project.epoch)return false;const current=foregroundBinding(binding.imageId,binding.targetId);return current&&foregroundCache.key(current)===foregroundCache.key(binding)&&current.raster===binding.raster}
function captureForegroundSelection(){if(foregroundCache.syncEpoch(project.epoch)){foregroundPending.clear();foregroundDisplay=null;foregroundAnalysis=null}if(foregroundDisplay&&foregroundCache.get(foregroundDisplay.binding)===foregroundDisplay&&board.suggestions===foregroundDisplay.suggestions)foregroundDisplay.selectedId=board.suggestedId}
function restoreForegroundPreview(){const binding=foregroundBinding(project.image?.id,selectedTargetId||wf().workpiece.id),entry=foregroundCache.get(binding);foregroundAnalysis=entry?.analysis||null;foregroundDisplay=null;board.suggestions=[];board.suggestedId=null;if(!entry)return;if(project.getRegion(binding.targetId,binding.imageId))entry.visible=false;if(entry.visible){foregroundDisplay=entry;board.suggestions=entry.suggestions;board.suggestedId=entry.suggestions.some(c=>c.id===entry.selectedId)?entry.selectedId:entry.suggestions[0]?.id||null}}
async function proposeForeground(proposal){captureForegroundSelection();const binding=foregroundBinding(project.image?.id,proposal.target_id);if(!binding)throw Error('图片或目标已不存在');foregroundPending.delete(foregroundCache.key(binding));const candidate={id:'agent-'+crypto.randomUUID(),points:structuredClone(proposal.points),reason:proposal.reason,source:'agent',imageId:binding.imageId,inputSha256:binding.inputSha256,epoch:binding.epoch,targetId:binding.targetId};foregroundCache.put(binding,{suggestions:[candidate],selectedId:candidate.id,analysis:null,visible:true});selectedTargetId=proposal.target_id;page=6;render();const imageId=binding.imageId,epoch=binding.epoch,image=project.data.images.find(i=>i.id===imageId),source=inquiryView.projectCards.spaces().sources.find(s=>s.selectedImageId===imageId)||inquiryView.projectCards.spaces().sources[0];
 if(source){const added=await inquiryView.projectCards.addOriginal(source,image);if(project.epoch!==epoch||project.image?.id!==imageId)return;const item=added?.item||inquiryView.board().items.find(i=>inquiryView.asset(i)?.source?.imageId===imageId&&inquiryView.asset(i)?.source?.coordinateSpace==='original-image-pixels');if(item){project.addInquiryAnnotation(inquiryView.boardId,item.id,{type:'pen',points:proposal.points.map(({x,y})=>({x,y})),text:'Agent 范围提议（尚未采用） · '+(project.getTarget(proposal.target_id)?.name||'')+' · '+proposal.reason,color:'#ffcc66',strokeWidth:2},{actor:'agent'});inquiryView.render();}}
 status('Agent 提出范围，已显示于当前画板；请看图后采用或修正')}
function assertCurrentCandidate(candidate,targetId){const entry=foregroundCache.get(foregroundBinding(project.image?.id,targetId));if(!candidate||candidate.imageId!==project.image?.id||candidate.inputSha256!==project.image?.sha256||candidate.epoch!==project.epoch||candidate.targetId!==targetId||!entry?.visible||!entry.suggestions.includes(candidate))throw Error('候选与目前图片、对象或参数不匹配，请重新选取')}
async function suggest({reuse=false}={}){if(!project.image)throw Error('请先导入图片');captureForegroundSelection();const binding=foregroundBinding(),key=foregroundCache.key(binding),cached=foregroundCache.get(binding);if(reuse&&cached)return {status:cached.analysis?.result?.status||'PROPOSED',candidates:cached.suggestions};if(reuse&&foregroundPending.has(key))return foregroundPending.get(key).promise;const request={};foregroundPending.set(key,request);status('正在从原图分析前景候选…');request.promise=(async()=>{try{const result=await project.suggestForeground(binding.imageId,binding.parameters);if(foregroundPending.get(key)!==request||!foregroundBindingCurrent(binding))return {status:'STALE',candidates:[]};const runId=crypto.randomUUID(),computedAt=new Date().toISOString();if(result.trace)result.trace.binding={inputSha256:binding.inputSha256,runId,computedAt};const analysis={imageId:binding.imageId,epoch:binding.epoch,inputSha256:binding.inputSha256,runId,computedAt,result},suggestions=(Array.isArray(result)?result:result.candidates||[]).map(c=>({...c,source:'local_foreground',imageId:binding.imageId,inputSha256:binding.inputSha256,epoch:binding.epoch,targetId:binding.targetId,computedAt,runId,parameters:result.parameters}));foregroundCache.put(binding,{analysis,suggestions,selectedId:suggestions[0]?.id||null,visible:!project.getRegion(binding.targetId,binding.imageId)});if(project.image?.id===binding.imageId){render();status(suggestions.length?'已从本图像素生成候选；尚未确认为工件。':'未找到可靠候选，请查看中间图或用矩形、钢笔圈定。')}const {trace,...summary}=result;return summary}finally{if(foregroundPending.get(key)===request)foregroundPending.delete(key)}})();return request.promise}

function candidateSource(c){return {kind:c.source==='agent'?'agent':'local_foreground',candidateId:c.id,imageId:c.imageId,inputSha256:c.inputSha256,method:c.method||'Agent 范围提议',quality:c.quality||null,computedAt:c.computedAt||null,runId:c.runId||null,parameters:c.parameters||null,reason:c.reason||''}}
function sourceLabel(source){if(!source)return '项目保存的范围（旧版未记录来源）';if(source.kind==='local_foreground')return '本机像素分析 → 人工采用';if(source.kind==='agent')return 'Agent 提议 → 人工采用';return source.initialSource?'人工修正（保留初始来源）':'人工圈选'}
let foregroundOpenGeneration=0;
async function openForegroundEvidence({imageId=project.image?.id,recompute=false}={}){
 const generation=++foregroundOpenGeneration,epoch=project.epoch;
 if(working)throw Error('请等目前运算完成');
 if(!imageId)throw Error('请先导入图片');
 await project.selectImage(imageId);
 await project.ensureImagePixels(imageId);
 if(generation!==foregroundOpenGeneration||epoch!==project.epoch||project.image?.id!==imageId)return {status:"STALE"};
 captureForegroundSelection();
 const binding=foregroundBinding(imageId),region=project.getRegion(wf().workpiece.id,imageId);
 if(recompute||(!region&&!foregroundCache.get(binding)))await suggest({reuse:!recompute});
 if(generation!==foregroundOpenGeneration||epoch!==project.epoch||project.image?.id!==imageId)return {status:"STALE"};
 const entry=foregroundCache.get(foregroundBinding(imageId));
 foregroundAnalysis=entry?.analysis||null;foregroundDisplay=entry||null;
 board.suggestions=entry?.suggestions||[];
 board.suggestedId=entry?.selectedId||board.suggestions[0]?.id||null;
 showRegionSource();
 return {imageId,candidates:board.suggestions.map(c=>({id:c.id,points:c.points,source:c.source})),confirmed:!!region};
}
function showRegionSource(){const t=wf().workpiece,region=project.getRegion(t.id),candidate=board.suggestions.find(c=>c.id===board.suggestedId),source=region?t.regionSources?.[project.image.id]:candidate&&candidateSource(candidate),body=$('sourceBody');body.replaceChildren();body.append(dataLine('来源',region?sourceLabel(source):candidate?.source==='agent'?'Agent 提议，尚未采用':'由本图像素自动计算，尚未采用'),el('p',source?.method==='Otsu threshold + connected component convex envelope'?'方法：Otsu 灰阶阈值 → 亮／暗连通区 → 凸包。候选按面积排序，并不代表最可能的工件。':source?.kind==='manual'?'此范围由人工圈选、拖动或编辑顶点保存，没有自动定位计算。':source?.method||'旧版未保存生成方式，不能追溯为自动或人工。'),dataLine('原图 SHA-256',project.image.sha256?.slice(0,16)+'…'));if(source?.parameters)body.append(dataLine('阈值来源',source.parameters.thresholdMode==='manual'?'人工设置':'Otsu 自动计算'));if(source?.quality){const q=source.quality;body.append(dataLine('本图阈值',String(q.threshold)),dataLine('候选极性',q.polarity==='bright'?'亮于背景':'暗于背景'),dataLine('采样间隔',q.sample_step+' px'))}if(source?.initialSource)body.append(dataLine('初始来源',sourceLabel(source.initialSource)));if(source?.at||source?.computedAt)body.append(dataLine('记录时间',source.at||source.computedAt));body.append(el('p','这是范围提议，不是精密轮廓，也没有证明它就是工件。凹陷会被凸包填平，钢笔圈选目前亦不是前景像素遮罩；请人工确认或修正。'));const cached=foregroundAnalysis,cachedValid=cached&&cached.epoch===project.epoch&&cached.imageId===project.image.id&&cached.inputSha256===project.image.sha256&&(!region&&!candidate||source?.kind==='local_foreground'&&source.runId===cached.runId),analysis=cachedValid?cached.result:null;foregroundView.open({analysis,candidate:analysis?.candidates?.find(c=>c.id===(candidate?.id||source?.candidateId))||(!analysis&&source?.candidateId?{id:source.candidateId}:null),sourceKind:source?.kind||'unknown',confirmed:!!region,parameters:source?.parameters||{},region:region||candidate?.points||null,provenance:analysis?'本次本机分析 · 原图像素即时计算'+(region?' · 已人工采用':' · 尚未采用'):sourceLabel(source)})}
function renderWorkpiece(){const w=wf().workpiece,box=$('stagePanel');box.append(section('目标工件',textInput('名称',w.name,v=>project.setWorkpiece({name:v})),btn('从图片找范围候选',suggest)));const region=project.getRegion(w.id);if(region){box.append(section('已圈定此图',el('span',sourceLabel(w.regionSources?.[project.image.id]),'badge'),el('p',`${region.length} 个顶点。可直接拖动整体或顶点；右键修改说明或删除。`),btn('查看生成过程',showRegionSource,'mini'),btn('重新圈选',()=>board.setMode('rect'))))}else if(board.suggestions.length){box.append(section('前景范围候选',...board.suggestions.slice(0,3).map((c,i)=>btn(`候选 ${i+1}${c.id===board.suggestedId?' ✓':''}`,()=>{board.suggestedId=c.id;render()},c.id===board.suggestedId?'active':''))));box.append(el('p',board.suggestions[0]?.source==='agent'?'Agent 提议，尚未确认。':'本图像素分析候选，尚未确认为工件。'),btn('查看生成过程',showRegionSource,'mini'))}else box.append(el('p','没有候选时，按矩形或钢笔直接圈出工件。'),btn('查看生成过程',showRegionSource,'mini'));box.append(el('div',undefined,'spacer'));const used=wf().references.filter(r=>(r.extractedText||r.text)&&r.association==='CONFIRMED');box.append(el('p',used.length?`已确认可读资料 ${used.length} 份。本机范围候选仅使用原图像素。`:'本机范围候选仅使用原图，并非 Agent 语意识别。'));$('boardBadge').textContent=board.mode==='pen'?'逐点圈选 · Enter 闭合':region?'已保存范围 · '+sourceLabel(w.regionSources?.[project.image.id]):board.suggestions[0]?.source==='agent'?'本图 Agent 提议 · 待人工确认':board.suggestions.length?'本图像素候选 · 待人工确认':'本图尚无候选 · 可分析或手动圈定'}

function renderParts(){const w=wf(),box=$('stagePanel'),all=[w.workpiece,...w.parts];targetPage=Math.min(targetPage,Math.max(0,Math.ceil(all.length/2)-1));box.append(section('对象',btn('＋ 新增部件',()=>openPart()),...all.slice(targetPage*2,targetPage*2+2).map((t,i)=>{const b=btn('',()=>{selectedTargetId=t.id;render()},'target-card'+(t.id===selectedTargetId?' active':''));b.append(el('strong',`${targetPage*2+i+1} · ${t.name}`),el('small',project.getRegion(t.id)?'此图已有圈选':'此图尚未圈选'));return b}),pager(targetPage,Math.ceil(all.length/2),x=>targetPage=x)));const t=target(selectedTargetId);if(board.suggestions.length&&board.suggestedId){const proposal=board.suggestions.find(x=>x.id===board.suggestedId);box.append(btn('采用 Agent 建议范围',()=>{assertCurrentCandidate(proposal,selectedTargetId);project.setRegion(selectedTargetId,proposal.points,project.image.id,candidateSource(proposal));board.suggestions=[];board.suggestedId=null;render()},'active'))}box.append(section('目前对象',el('p',t?.description||'在图上指出范围，文字说明可右键编辑。'),btn('编辑名称与说明',()=>t?.id===w.workpiece.id?openTargetNote():openPart(t?.id)),btn('部件与对象关系',showRelations)));box.append(el('div',undefined,'spacer'));box.append(el('p',`已建立 ${w.parts.length} 个通用部件、${w.relations.length} 条关系。可只教本次会用到的对象。`));$('boardBadge').textContent=`目前：${t?.name||'请选对象'} · 右键编辑`}
function renderQuality(){const w=wf(),box=$('stagePanel'),c=check();checkPage=Math.min(checkPage,Math.max(0,Math.ceil(w.checks.length/2)-1));box.append(section('检查项',btn('＋ 建立检查项',()=>openCheck()),...w.checks.slice(checkPage*2,checkPage*2+2).map(x=>btn(x.name,()=>{activeCheckId=x.id;render()},'target-card'+(x.id===activeCheckId?' active':'')))));if(w.checks.length>2)box.append(pager(checkPage,Math.ceil(w.checks.length/2),x=>checkPage=x));if(c){const labelled=project.data.images.filter(i=>i.labels?.[c.id]&&!i.labels[c.id].needsReview).length;box.append(section(c.name,dataLine('对象',target(c.targetId)?(target(c.targetId).name|| (c.targetId===w.workpiece.id?'工件（未命名）':'部件（未命名）')):'已删除'),dataLine('方式',kindName(c.kind)),dataLine('合格条件',c.kind==='presence'?(c.expected===false?'应不存在':'应存在'):`${c.min??'待定'} – ${c.max??'待定'} ${c.unit}`),dataLine('人工答案',`${labelled} / ${project.data.images.length} 张`),btn('编辑规格与依据',()=>openCheck(c.id)),btn('删除此检查项',()=>{if(confirm('删除此检查项？人工记录会保留在项目历史中。'))project.removeCheck(c.id)},'danger')));const bar=el('div',undefined,'content-bar'),l=project.image?.labels?.[c.id];bar.append(el('p',`${c.name} · 目前图人工答案：${l?.status||'未标注'}${l?.reason?' · '+l.reason:''}${l?.needsReview?'（规格已变更，需复核）':''}`),btn('标记本图 OK／NG 与原因',()=>editMetadata(project.image.id,c.id)));$('pageContent').append(bar)}else box.append(el('p','先选检查对象与问题，再结合实例补充合格条件。没有默认工件或公差。'));board.targetId=c?.targetId||null;box.append(el('div',undefined,'spacer'));box.append(el('p','每张图可以不同检查项分别 OK／NG。人工答案不会被模型或算法覆写。'))}
function kindName(k){return {width:'实际边缘宽度',height:'实际边缘高度',center_distance:'两区域中心距',angle:'边缘倾角',presence:'目标存在性'}[k]||k}
function overlays(result){const out=[];for(const [id,t]of Object.entries(result?.targets||{})){const m=t.measurement;if(m?.corners)out.push({points:m.corners,color:'#b1f3cb'});if(m?.edges)for(const edge of Object.values(m.edges)){const g=edge.geometry||edge.selected?.geometry;if(g?.from)out.push({from:g.from,to:g.to})}if(t.location?.bounds){const b=t.location.bounds;out.push({points:[{x:b.x,y:b.y},{x:b.x+b.width,y:b.y},{x:b.x+b.width,y:b.y+b.height},{x:b.x,y:b.y+b.height}],color:'#89bbec'})}}return out}
function renderRecipe(){if(project.data.algorithmRuns?.length){const notice=el('div',undefined,'row');notice.append(el('small','目前显示内置方案；Agent 程序结果另有来源。'),btn('查看 Agent 结果',async()=>{const run=readAlgorithmRun(project),display=defaultAlgorithmPresentation(run);if(display)await showAlgorithmPresentation(proposeAlgorithmPresentation(project,{run_id:run.runId,presentation_json:JSON.stringify(display)}));else algorithmView.open(run)},'mini'));$('pageContent').append(notice);}planView.render($('stagePanel'),$('pageContent'),{checkId:activeCheckId,working})}

async function runCurrent({stayOnBoard=false}={}){if(working)return;if(project.data.activeAlgorithmPresentationId)return rerunActiveAlgorithm({stayOnBoard});if(project.image?.algorithmMeasurement)throw Error('此图已有程序量测绑定，请先打开该程序结果；禁止回落到旧方案');working=true;render();status('正在定位与量测原图…');try{await project.runImage();status('试跑完成，请核对图中证据与结果')}finally{working=false;render()}}
function renderValidation(){const w=wf(),v=w.validation,pageSize=innerHeight<800?2:4,view=el('div',undefined,'result-area');if(!v){view.append(el('h2','准备验证目前方案'),el('p','逐张重算，与每个检查项的人工答案比对。未标注图片仍检测，但不计入准确度。','muted'),btn('执行全部图片',validateAll,'primary'));$('boardArea').append(view);return}const cards=el('div',undefined,'summary-cards');for(const [label,value]of [['标注项',v.labeled],['正确',v.correct],['漏检',v.rows.filter(r=>r.expected==='NG'&&r.actual==='OK').length],['误拒',v.rows.filter(r=>r.expected==='OK'&&r.actual==='NG').length],['无法判定',v.unknown]]){const c=el('div',undefined,'summary-card');c.append(el('strong',value),el('span',label));cards.append(c)}view.append(cards,el('p',`验证状态：${v.status} · 独立标注 ${v.independentLabeled} 项 · 方案 ${v.recipeRevision}`,'muted'));const blockers=project.locationReviewBlockers();if(blockers.length)view.append(el('p',`禁止发布：${blockers.length} 项定位错误尚未人工重核解决。请修正方案并确认定位。`,'plan-warning'));resultPage=Math.min(resultPage,Math.max(0,Math.ceil(v.rows.length/pageSize)-1));const table=el('table',undefined,'validation-table'),head=el('tr');['图片／检查项','人工','算法','原因'].forEach(x=>head.append(el('th',x)));table.append(head);for(const row of v.rows.slice(resultPage*pageSize,resultPage*pageSize+pageSize)){const tr=el('tr');const titleCell=el('td'),title=el('span',row.imageName+' · '+row.checkName,'result-image-name');title.title=title.textContent;titleCell.append(title);tr.append(titleCell,el('td',row.expected||'未标注'),el('td',row.actual));const last=el('td');last.append(el('span',row.reason.slice(0,100)),btn('看图',()=>{project.selectImage(row.imageId);activeCheckId=row.checkId;page=6;render()}));tr.append(last);table.append(tr)}view.append(table);const bar=el('div',undefined,'row between');bar.append(pager(resultPage,Math.ceil(v.rows.length/pageSize),x=>resultPage=x),btn('导出验证 CSV',exportReport));view.append(bar);if(w.publication)view.append(el('p',w.publication.status==='PUBLISHED'?`已发布版本 ${w.publication.recipeRevision} · ${w.publication.at}`:'已发布版本已失效，需重新验证','publication'));$('boardArea').append(view);const b=el('div',undefined,'content-bar');b.append(btn(working?'停止后续图片':'重新验证全部',()=>working?(stopRequested=true):validateAll()),el('p',wf().lastChangeReason&&v.status==='STALE'?'依赖已改变：'+wf().lastChangeReason:''));$('pageContent').append(b)}
async function validateAll(){if(working)return;if(agent.busy)throw Error('请先等 Agent 完成或停止对话');working=true;stopRequested=false;render();try{const v=await project.validate((i,n)=>status(`正在验证 ${Math.min(i+1,n)} / ${n}`),()=>stopRequested);status(v.status==='PASSED'?'验证通过，请查看独立样本与发布条件':'验证完成，请处理不一致或 UNKNOWN')}finally{working=false;render()}}
async function selectImage(id){if(working||!project.data.images.some(i=>i.id===id)||id===project.image?.id)return;captureForegroundSelection();agent.stop();board.cancel();await project.selectImage(id);render();if(page===3&&!project.getRegion(wf().workpiece.id)&&!foregroundCache.get(foregroundBinding()))await suggest({reuse:true})}
function renderImages(){imageStrip.render({images:project.data.images,activeId:project.image?.id,disabled:working,visible:![2,7].includes(page)&&project.data.images.length>0,label:image=>check()?image.labels?.[check().id]?.status:image.expected?.status})}
function renderNext(){const b=$('next');b.disabled=working;const messages={1:'确认图片与配置 →',2:'开始识别工件 →',3:'采用工件并继续 →',4:'开始品质示教 →',5:'建立检测方案 →',6:'验证全部图片 →',7:'发布此检测版本'};b.textContent=messages[page];if(page===1)b.disabled=working||!project.image;if(page===3)b.disabled=working||!(project.getRegion(wf().workpiece.id)||board.suggestions.some(c=>c.id===board.suggestedId));if(page===5)b.disabled=working||!wf().checks.length;if(page===6)b.disabled=working||(pipelineMode()?!wf().pipelinePlan:wf().recipe?.status!=='READY');if([6,7].includes(page)&&(pipelineMode()||project.data.activeAlgorithmPresentationId)){b.hidden=true;}else b.hidden=false;if(page===7)b.disabled=working||wf().validation?.status!=='PASSED'||!wf().validation?.independentLabeled||project.locationReviewBlockers().length>0;$('back').disabled=working||page===1;}
async function next(){if(working)return;if(project.data.activeAlgorithmPresentationId&&page===6)return go(7);if(project.data.activeAlgorithmPresentationId&&page===7)throw Error('程序方案仍是试算；尚未完成独立图片集验证，不能发布');if(page===1){ensureProfile();return go(2)}if(page===2)return go(3);if(page===3){if(!project.getRegion(wf().workpiece.id)){const c=board.suggestions.find(c=>c.id===board.suggestedId);if(!c)throw Error('请选候选或圈定工件');assertCurrentCandidate(c,wf().workpiece.id);project.setRegion(wf().workpiece.id,c.points,project.image.id,candidateSource(c))}return go(4)}if(page===4)return go(5);if(page===5){project.buildRecipe();return go(6)}if(page===6){if(wf().pipelinePlan)return batchGoalPipeline();await go(7);return validateAll()}if(page===7){project.publish();status('已冻结并发布目前配方；修改依赖会使此发布失效');render()}}
let canvasImportTarget=null;
let referenceImportPending=false;
function folderImportPrompt(folderName){
 return new Promise(resolve=>{
  const d=document.createElement('dialog');d.className='folder-import-choice';d.setAttribute('aria-label','文件夹导入方式');
  const title=document.createElement('h2');title.textContent='已选择图片文件夹';
  const note=document.createElement('p');note.textContent=`「${folderName||'未命名文件夹'}」包含多张图片，请选择导入方式。`;
  const actions=document.createElement('div');actions.className='folder-import-choice-actions';
  const finish=choice=>{d.close();d.remove();resolve(choice)};
  for(const [choice,label,cls] of [['cancel','取消导入','danger'],['classify','以文件夹名称作为分类导入','primary'],['agent','对话 Agent','primary'],['defer','只导入图片，稍后处理','']]){const b=document.createElement('button');b.type='button';b.textContent=label;b.className=cls;b.onclick=()=>finish(choice);actions.append(b)}
  d.append(title,note,actions);d.addEventListener('cancel',e=>{e.preventDefault();finish('cancel')},{once:true});document.body.append(d);d.showModal();
 });
}
function folderClassificationDecisions(task,folderName){
 const decisions={};
 for(const group of task.structure.groups){const parts=String(group.path||'').split('/').filter(Boolean);const category=parts.length>1?parts[1]:folderName;if(category)decisions[group.id]={category,quality:/^(ok|good|良品)$/i.test(category)?'OK':/^(ng|bad|fail|不良|未焊)$/i.test(category)?'NG':undefined};}
 return decisions;
}
async function importImages(folder,sourceId,boardId){if(sourceId)canvasImportTarget={sourceId,boardId};if(working)return;const imported=isTauri()?await invoke('import_dataset_images',{folder}):null;const files=imported?.images||null;if(!isTauri()){(folder?$('browserFolder'):$('browserImages')).click();return}if(!files?.length)return;const folderName=imported.fileStructure?.find?.(entry=>entry.kind==='directory')?.path?.split?.('/')[0]||files[0]?.sourceRelativePath?.split?.('/')[0]||'图片文件夹';const choice=folder?await folderImportPrompt(folderName):'agent';if(choice==='cancel')return;await addImages(files,imported.fileStructure,{showManager:choice==='agent',folderClassification:choice==='classify',autoAnalyze:choice==='agent'})}
async function addImages(files,fileStructure,{showManager=false,folderClassification=false,autoAnalyze=true}={}){
 working=true;const destination=canvasImportTarget;canvasImportTarget=null;const before=new Set(project.data.images.map(i=>i.id));
 try{
  const home=projectCanvasHome(),targetBoard=project.ensureInquiry().boards.find(b=>b.id===(destination?.boardId||home.board.id)),source=targetBoard.projectSpaces.sources.find(x=>x.id===(destination?.sourceId||home.source.id));
  await project.addImages(files.map(file=>({...file,sourceId:source.id})),decode);
  const added=project.data.images.filter(image=>!before.has(image.id));project.bindCanvasImages(targetBoard.id,source.id,[...new Set([...source.imageIds,...added.map(image=>image.id)])]);
  if(added.length){await project.selectImage(added[0].id);let sourceProfile=source.profileId||source.imageIds.map(id=>project.imageRecord(id)?.profileId).find(Boolean);if(!sourceProfile)sourceProfile=project.setProfile({name:source.title+' · 成像配置',width:added[0].width,height:added[0].height}).id;project.updateCanvasSpace(targetBoard.id,source.id,{profileId:sourceProfile});project.assignProfiles(added.map(image=>image.id),sourceProfile);}
  const managerTask=added.length?imageManager.enqueue(source.id,added,fileStructure,{open:showManager,autoAnalyze}):null;
  if(managerTask&&folderClassification){const task=imageManagerTasks(project,source.id).find(t=>t.id===managerTask);if(task){const decisions=folderClassificationDecisions(task,folderNameFromStructure(fileStructure));confirmImportMeaning(project,managerTask,decisions,{applyLabels:true});}}
  page=6;board.imageId=null;status(managerTask?(imageManager.task(managerTask).status==='FAILED'?'图片已加入；目录分析未启动，请点来源卡的「分析失败」查看原因。':'图片已加入；图像管理员正在整理目录含义，进度显示在来源卡。'):'图片索引已加入图像源。');
 }finally{working=false;render();inquiryView.fit();}
}

function folderNameFromStructure(fileStructure=[]){return fileStructure.find?.(entry=>entry.kind==='directory')?.path?.split?.('/')[0]||'图片文件夹'}

function readData(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file)})}
async function importReferences(referenceId,boardId,droppedFiles,onReading){
 if(referenceImportPending)throw Error('正在加入资料，请稍候再试');
 referenceImportPending=true;
 try{
  const epoch=project.epoch,home=referenceId?null:projectCanvasHome(),targetBoard=boardId||home?.board.id,targetSpace=referenceId||home?.reference.id;
  let records;
  if(droppedFiles)records=await readReferenceFiles(droppedFiles,{readData,onReading});
  else if(isTauri()){records=(await invoke('import_references')||[]).map(f=>({...f,type:f.mime?.startsWith('text/')?'text':'attachment',extractedText:f.text||undefined}));if(records.length)onReading?.();}
  else records=await readReferenceFiles(await chooseReferenceFiles($('browserReferences')),{readData,onReading});
  if(!records.length)return {count:0,cancelled:true};
  if(project.epoch!==epoch)throw Error('项目已切换，这批资料未加入；请在目前项目重新选取');
  const imported=project.importCanvasReferences(targetBoard,targetSpace,records);render();
  return {count:imported.length,referenceIds:imported.map(record=>record.id)};
 }finally{referenceImportPending=false}
}
let canvasProfileTarget=null;
async function configureCanvasSource({sourceId,boardId}){const source=project.ensureInquiry().boards.find(b=>b.id===boardId)?.projectSpaces?.sources.find(s=>s.id===sourceId);const image=project.data.images.find(i=>i.id===(source?.selectedImageId||source?.imageIds[0]));if(!image)throw Error('请先在这个图像源导入图片');await project.selectImage(image.id);canvasProfileTarget={boardId,sourceId};openProfile();}

function workspaceView(){return {inspectionSelection:project.inspectionSelection||null,flowRailCollapsed:document.body.classList.contains('flow-rail-collapsed'),history:{...historyLocation},page,selectedTargetId,activeCheckId,intentChatExpanded,board:{scale:board.scale,x:board.x,y:board.y},inquiry:{focusedWorkspaceVersion:1,outputMode:inquiryView.outputView.mode,outputNodeId:inquiryView.outputView.schemeNodeId,opened:inquiryView.opened&&!inquiryView.historicalSnapshot,embedded:inquiryView.embedded,boardId:inquiryView.boardId,zoom:inquiryView.zoom,pan:{...inquiryView.pan},selected:[...inquiryView.selected],activeThreadId:inquiryView.activeThreadId||null,tool:inquiryView.tool,color:inquiryView.color,strokeWidth:inquiryView.strokeWidth,annotationSelections:[...inquiryView.annotationSelections],evidencePage:inquiryView.programFlow.evidencePage,detailsOpen:!!inquiryView.programFlow.detailsOpen,section:inquiryView.programFlow.section,flowGraph:inquiryView.programFlow.map?.snapshot(),localGraph:{...inquiryView.programFlow.localGraph},visualMode:inquiryView.programFlow.visualMode,visualKey:inquiryView.programFlow.visualKey,cameras:[...inquiryView.programFlow.cameras]}};}
function projectContent(){inquiryView.flushQuestionDrafts();return serializeProject({...project.data,workspaceView:workspaceView()});}
function showLoadWarnings(message=''){document.getElementById('projectLoadNotice')?.remove();if(!message&&!project.loadWarnings?.length)return;const notice=el('section',undefined,'project-load-notice');notice.id='projectLoadNotice';notice.setAttribute('role','status');notice.append(el('span',[message,...(project.loadWarnings||[]).map(w=>w.message)].filter(Boolean).join('；')),btn('知道了',()=>notice.remove()));document.querySelector('.work-area').append(notice);}
async function restoreWorkspaceView(view={}){
 toggleFlowRail(!!view.flowRailCollapsed);if(view.inspectionSelection?.recordRef&&isTauri())try{await openInspectionUnit(view.inspectionSelection.recordRef);}catch(error){status('历史单件尚未载入：'+error.message);}
 historyLocation={path:typeof view.history?.path==='string'?view.history.path:null,projectId:typeof view.history?.projectId==='string'?view.history.projectId:null};
 inquiryView.restoring=true;try{
 page=6;selectedTargetId=target(view.selectedTargetId)?view.selectedTargetId:wf().workpiece.id;activeCheckId=wf().checks.some(c=>c.id===view.activeCheckId)?view.activeCheckId:wf().checks[0]?.id||null;intentChatExpanded=view.intentChatExpanded===undefined?true:!!view.intentChatExpanded;
 const saved=view.inquiry,existing=saved?.opened&&project.ensureInquiry().boards.find(b=>b.id===saved.boardId);
 if(existing){inquiryView.workflowImageId=project.image?.id;inquiryView.embedded=true;await inquiryView.open({boardId:existing.id});}
 render();board.fit();
 if(view.board&&Number.isFinite(view.board.scale)&&view.board.scale>0&&Number.isFinite(view.board.x)&&Number.isFinite(view.board.y)){board.scale=view.board.scale;board.x=view.board.x;board.y=view.board.y;board.imageId=project.image?.id;board.paint();}
 if(existing){if(['output','canvas'].includes(saved.outputMode))inquiryView.outputView.mode=saved.focusedWorkspaceVersion===1||existing.title.startsWith('讨论 · ')?saved.outputMode:'output';if(typeof saved.outputNodeId==='string')inquiryView.outputView.schemeNodeId=saved.outputNodeId;if(saved.localGraph&&typeof saved.localGraph.expanded==='boolean'){const g=saved.localGraph;inquiryView.programFlow.localGraph={expanded:g.expanded,x:Number.isFinite(g.x)?Math.max(0,g.x):10,y:Number.isFinite(g.y)?Math.max(0,g.y):10,manual:g.manual===true,inPage:0,outPage:0};}if(Number.isFinite(saved.zoom)&&saved.zoom>0&&Number.isFinite(saved.pan?.x)&&Number.isFinite(saved.pan?.y)){inquiryView.zoom=saved.zoom;inquiryView.pan={...saved.pan};}inquiryView.selected=new Set((saved.selected||[]).filter(id=>existing.items.some(i=>i.id===id)));if((project.data.canvasThreads||[]).some(t=>t.id===saved.activeThreadId))inquiryView.activeThreadId=saved.activeThreadId;if(['select','pen','mask','rect','ellipse','line','arrow','text','find-line','find-circle'].includes(saved.tool))inquiryView.tool=saved.tool;if(/^#[a-f0-9]{6}$/i.test(saved.color||''))inquiryView.color=saved.color;if([1,3,6,12,24].includes(saved.strokeWidth))inquiryView.strokeWidth=saved.strokeWidth;inquiryView.annotationSelections=new Set((saved.annotationSelections||[]).filter(key=>typeof key==='string'));inquiryView.programFlow.evidencePage=Number.isInteger(saved.evidencePage)&&saved.evidencePage>=0?saved.evidencePage:0;inquiryView.programFlow.detailsOpen=!!saved.detailsOpen;if(['image','histogram'].includes(saved.visualMode))inquiryView.programFlow.visualMode=saved.visualMode;if(typeof saved.visualKey==='string')inquiryView.programFlow.visualKey=saved.visualKey;if(['tool','parameters','boundary'].includes(saved.section))inquiryView.programFlow.section=saved.section;if(Array.isArray(saved.cameras))inquiryView.programFlow.cameras=new Map(saved.cameras.filter(row=>Array.isArray(row)&&row.length===2&&Number.isFinite(row[1]?.zoom)&&row[1].zoom>0&&Number.isFinite(row[1].pan?.x)&&Number.isFinite(row[1].pan?.y)&&Array.isArray(row[1].selected)&&project.ensureInquiry().boards.some(b=>b.id===row[0])));inquiryView.render();inquiryView.paint();if(saved.flowGraph)inquiryView.programFlow.map?.restore(saved.flowGraph,{knownRunIds:(project.data.algorithmRuns||[]).map(run=>run.runId)});}
 history.replaceState(null,'','#'+page);
 }finally{inquiryView.restoring=false;}
}
async function loadProject(data,{resume=false,view,path=null}={}){
 if(!resume&&sessionRecovery.restoring)await sessionRecovery.ready;
 if(!resume&&working)throw Error('请等目前操作完成再打开项目');
 if(!resume&&project.dirty&&!await confirmAction('目前项目有未保存的修改。开启另一个项目会取代目前画面；请先保存需要保留的内容。',{confirmLabel:'开启另一个项目'})){status('已取消开启；目前项目保留。');return false;}
 const incoming=typeof data==='string'?JSON.parse(data):data;intentCanvasToken++;inquiryView.workflowPending=null;working=true;render();
 try{agent.stop();await project.load(incoming,decode);inquiryView.close();inquiryView.unembed();inquiryView.images.clear();inquiryView.questionDrafts.clear();inquiryView.hasOpened=false;inquiryView.boardId=null;inquiryView.workflowImageId=null;inquiryView.selected.clear();algorithmView.close();quotedToolReference=null;agent.reset();board.imageId=null;
 const activeBoard=project.ensureInquiry().activeBoardId;const savedView=view||incoming.workspaceView||(project.data.algorithmRuns?.length&&activeBoard?{page:6,inquiry:{opened:true,embedded:true,boardId:activeBoard}}:{page:1});
 openedProjectTitle=String(path||savedView.history?.path||'').split(/[\\/]/).filter(Boolean).at(-1)?.replace(/\.agentcv$/i,'')||'';await restoreWorkspaceView(savedView);if(path)historyLocation.path=path;project.dirty=false;if(!resume)sessionRecovery.acceptProject(JSON.parse(project.serialize()),path);working=false;if(!resume)await sessionRecovery.flush();showLoadWarnings(resume?'':'已打开项目'+(path?'：'+path:'')+' · '+(project.data.algorithmRuns?.length||0)+' 笔实算记录');status(project.loadWarnings?.length?'项目与图片已载入；解码像素有变更，历史结果保留，正式使用前需重算。':'已打开项目'+(path?'：'+path:'')+'；原图、产物与历史记录保留');return true;
 }catch(error){showLoadWarnings('打开项目失败：'+error.message);throw error;}finally{working=false;render();}
}
async function openProject(){if(!isTauri())return $('browserProject').click();const location=sessionRecovery.projectPath;const directory=location?location.replace(/[\\/][^\\/]+$/,''):null;const opened=await invoke('open_project',{directory});if(opened)await loadProject(opened.content,{path:opened.path});}
async function download(content,name,type='application/json'){const a=el('a');a.href=URL.createObjectURL(new Blob([content],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
async function saveProject(){inquiryView.flushQuestionDrafts();if(savingProject)return false;savingProject=true;const previousWorking=working;working=true;render();status('正在保存完整项目与产物，请稍候…');try{await inspectionArchive.flush();const content=projectContent();if(isTauri()){const path=await invoke('save_project_document',{content,path:sessionRecovery.projectPath||null});if(path){project.relocateProjectAssets(path);project.dirty=false;sessionRecovery.acceptProject(JSON.parse(projectContent()),path);let historyWarning='';if(historyLocation.path&&historyLocation.path!==path){try{historyLocation={...historyLocation,path:(await solutionVersions.attach(historyLocation.path,path)).path}}catch(error){historyWarning='；历史仍保存在原位置：'+String(error.message||error)}}else historyLocation.path=path;sessionRecovery.schedule();status('已保存完整项目'+historyWarning);return true;}status('已取消保存；目前内容仍未保存');return false;}await download(content,'project.agentcv.json');project.dirty=false;sessionRecovery.acceptProject(JSON.parse(content));status('已导出便携 JSON');return true;}finally{savingProject=false;working=previousWorking;render();}}
// A consultation's Save action must reach disk before reporting success.
// Existing projects use their current path; new projects retain local recovery
// until the human chooses a project filename.
async function persistCanvasConsultation(){
 if(isTauri()&&sessionRecovery.projectPath&&!await saveProject())throw Error('回答已记录，但项目尚未保存，请重试。');
 const saved=await sessionRecovery.flush();
 if(isTauri()&&!saved)throw Error('回答已记录，但工作阶段尚未保存，请重试。');
}
async function exportProject(){inquiryView.flushQuestionDrafts();if(isTauri()){const saved=await invoke('save_file',{content:projectContent(),report:false});if(saved)status('已导出便携 JSON')}else await download(projectContent(),'project.agentcv.json')}
async function exportReport(){const v=wf().validation;if(!v)throw Error('尚无验证报告');const quote=x=>'"'+String(x??'').replaceAll('"','""')+'"',rows=[['图片','检查项','人工答案','算法结果','数值','原因','人工原因','独立验证','比对类型'],...v.rows.map(r=>[r.imageName,r.checkName,r.expected||'',r.actual,project.data.images.find(i=>i.id===r.imageId)?.result?.checks?.[r.checkId]?.value??'',r.reason,r.labelReason,r.independent?'是':'否',!r.expected?'未标注':r.actual==='UNKNOWN'?'无法判定':r.expected==='NG'&&r.actual==='OK'?'漏检':r.expected==='OK'&&r.actual==='NG'?'误拒':'一致'])],content='\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n');if(isTauri())await invoke('save_file',{content,report:true});else await download(content,'agentcv-report.csv','text/csv')}
function openProfile(fresh=false){$('profileCameraFields').hidden=false;$('profileScaleFields').hidden=true;const p=fresh?null:profile();$('profileForm').dataset.id=p?.id||'';for(const [id,k]of Object.entries({profileName:'name',pixelPitch:'pixelSizeUm',magnification:'magnification',workingDistance:'workingDistanceMm',binningX:'binningX',binningY:'binningY',resampleX:'resampleX',resampleY:'resampleY',cropX:'cropX',cropY:'cropY'}))$(id).value=p?.[k]??(['cropX','cropY'].includes(id)?0:['binningX','binningY','resampleX','resampleY'].includes(id)?1:id==='profileName'?`成像配置 ${wf().profiles.length+(fresh?1:0)||1}`:'');const c=p?.calibration;$('scaleX').value=c?.mmPerPixelX??(c?.knownMm&&c?.pixels?c.knownMm/c.pixels:'');$('scaleY').value=c?.mmPerPixelY??(c?.knownMm&&c?.pixels?c.knownMm/c.pixels:'');$('calibrationSource').value=c?.source||'';$('calibrationVerified').checked=c?.verified===true;$('profileError').textContent='';$('profileDialog').showModal()}
function showReference(id){referenceId=id;referenceTextPage=0;const r=wf().references.find(r=>r.id===id);$('referenceTitle').textContent=r.name;$('referenceNote').value=r.note||'';$('referenceApplies').checked=r.association==='CONFIRMED';renderReferencePreview();$('referenceDialog').showModal()}
function renderReferencePreview(){const r=wf().references.find(r=>r.id===referenceId),box=$('referencePreview');box.replaceChildren();const text=r.extractedText||r.text;if(r.mime?.startsWith('image/')||r.status==='image'){const img=el('img');img.src=r.dataURL||r.dataUrl;box.append(img);$('refPage').textContent='图片原件'}else if(text){const chunks=Math.max(1,Math.ceil(text.length/1000));referenceTextPage=Math.max(0,Math.min(referenceTextPage,chunks-1));box.append(el('pre',text.slice(referenceTextPage*1000,referenceTextPage*1000+1000)));$('refPage').textContent=`${referenceTextPage+1} / ${chunks}`}else{box.append(el('p',r.parseNote||'原件已保存；目前尚未解析内容或3D几何，可用系统工具开启。'));$('refPage').textContent='未解析'}$('refPrev').disabled=!text||referenceTextPage===0;$('refNext').disabled=!text||(referenceTextPage+1)*1000>=text.length}
function openPart(id){const p=wf().parts.find(p=>p.id===id);editingPart=p?.id||null;$('partDialogTitle').textContent=p?'编辑部件':'新增通用部件';$('partName').value=p?.name||'';$('partDescription').value=p?.description||'';$('partDialog').showModal()}
function fillTargets(select,selected){select.replaceChildren();for(const t of project.targets){const o=el('option',t.name||'工件（未命名）');o.value=t.id;select.append(o)}if(selected)select.value=selected}
function showRelations(){fillTargets($('relationFrom'),selectedTargetId);fillTargets($('relationTo'));renderRelations();$('relationDialog').showModal()}
function renderRelations(){const box=$('relationList');box.replaceChildren();for(const r of wf().relations.slice(-3)){const row=el('div',undefined,'row between');row.append(el('span',`${target(r.from)?.name} ${relationNames[r.type]||r.type} ${target(r.to)?.name}`),btn('删除',()=>{project.setRelations(wf().relations.filter(x=>x!==r));renderRelations()},'danger'));box.append(row)}}
function openCheck(id,proposal=null){const c=wf().checks.find(c=>c.id===id),a=c||proposal||{};editingCheck=c?.id||null;$('checkDialogTitle').textContent=proposal?'核对 Agent 建议的检查项':c?'编辑检查项':'建立通用检查项';$('checkName').value=a.name||'';$('checkKind').value=a.kind||'width';fillTargets($('checkTarget'),a.targetId||a.target_id||selectedTargetId);fillTargets($('checkOther'),a.referenceId||a.reference_id||wf().parts[0]?.id);$('checkUnit').value=a.unit==='boolean'?'bool':a.unit||'px';$('checkMin').value=a.min??'';$('checkMax').value=a.max??'';$('checkPresence').value=String(a.expected!==false);$('checkBasis').value=a.basis||'';$('checkError').textContent='';checkKindFields();$('checkDialog').showModal()}
function checkKindFields(){const k=$('checkKind').value;$('otherTargetLabel').hidden=k!=='center_distance';$('presenceLabel').hidden=k!=='presence';$('minLabel').hidden=$('maxLabel').hidden=k==='presence';if(k==='angle')$('checkUnit').value='deg';if(k==='presence')$('checkUnit').value='bool';if(!['angle','presence'].includes(k)&&['deg','bool'].includes($('checkUnit').value))$('checkUnit').value='px';$('checkUnit').disabled=['angle','presence'].includes(k)}
function editMetadata(id,cid){editingImage=id;const img=project.data.images.find(i=>i.id===id);$('imageName').value=img.name;$('imageProfile').replaceChildren();for(const p of wf().profiles){const o=el('option',p.name);o.value=p.id;$('imageProfile').append(o)}$('imageProfile').value=img.profileId||'';$('labelCheck').replaceChildren();const global=el('option','整图已知判定（未指定检查项）');global.value='';$('labelCheck').append(global);for(const c of wf().checks){const o=el('option',c.name);o.value=c.id;$('labelCheck').append(o)}$('labelCheck').value=cid||'';metadataLabel();$('metadataDialog').showModal()}
function metadataLabel(){const img=project.data.images.find(i=>i.id===editingImage),cid=$('labelCheck').value,label=cid?img.labels?.[cid]:img.expected,select=$('expected');select.replaceChildren();for(const [value,title]of [['','未标注'],...(!cid?(project.purposeScheme?.classificationSpec?.categories||[]).map(c=>['category:'+c.id,c.label+' · '+({good:'良品',bad:'不良品',undetermined:'待定'})[c.quality]]):[]),['OK','OK'],['NG','NG'],['UNKNOWN','UNKNOWN']]){const option=el('option',title);option.value=value;select.append(option)}if(!cid&&label?.categoryIds?.length&& !project.purposeScheme?.classificationSpec?.categories?.some(c=>c.id===label.categoryIds[0])){const prior=el('option','旧分类 '+label.categoryIds.join('、')+'（需重新核对；保留原答案）');prior.value='preserve-existing';select.append(prior);select.value=prior.value}else select.value=!cid&&label?.categoryIds?.length===1?'category:'+label.categoryIds[0]:label?.status||'';$('labelReason').value=label?.reason||''}
function openTargetNote(){const t=target(selectedTargetId);if(!t)return;$('objectNote').value=t.description||'';$('noteDialog').showModal()}
async function openAuth(command){if(agent.busy||agent.preparing||profileSaving)throw Error('请等候目前对话完成');if(activeAdapterId()!=='pi')throw Error('此执行器未提供 Agent 帐户登录，请依套件说明配置帐户');$('authDialog').showModal();$('authStatus').textContent=command==='/logout'?'选择服务商后按「登出」。':'正在读取 Agent 认证入口…';if(!agent.connected){if(!isTauri()){$('authStatus').textContent='请在桌面版连接 Agent。';return}await agent.connect()}if(activeAdapterId()!=='pi')throw Error('此执行器未提供 Agent 帐户登录，请依套件说明配置帐户');await agent.wire({type:'auth_providers'})}
function authEvent(e){if(e.type==='auth_providers'){authProviders=e.providers||[];const select=$('authProvider'),previous=select.value;select.replaceChildren();for(const p of e.providers||[]){const o=el('option',`${p.name}${p.authenticated?' · 已配置':''}`);o.value=p.id;select.append(o)}select.value=previous||select.options[0]?.value||'';renderAuthMethods();if(!authPrompt)$('authStatus').textContent='选择服务商登录；额度与帐户权限由服务商管理。'}if(e.type==='auth_url'){authUrl=e.url;$('authChallenge').hidden=false;$('authOpenUrl').hidden=false;$('authInstructions').textContent=e.instructions||'请在浏览器完成服务商登录';$('authStatus').textContent='等候服务商授权…'}if(e.type==='auth_prompt'){authPrompt=e;$('authChallenge').hidden=false;$('authReplyForm').hidden=false;$('authPromptLabel').firstChild.textContent=e.message||'登录回复';$('authReply').placeholder=e.placeholder||'';$('authReply').type=e.secret?'password':'text';$('authReply').value='';if(e.options?.length)$('authInstructions').textContent=e.options.map(o=>`${o.id}：${o.label||o.name||o.id}`).join('\n');$('authReply').focus()}if(e.type==='auth_prompt_cancelled'){if(authPrompt?.id===e.id){authPrompt=null;$('authReplyForm').hidden=true;$('authReply').value=''}}if(e.type==='auth_info')$('authInstructions').textContent=e.message||'';if(['auth_success','auth_error','auth_cancelled'].includes(e.type)){authPrompt=null;authUrl=null;$('authReply').value='';$('authReplyForm').hidden=true;$('authOpenUrl').hidden=true;$('authStatus').textContent=e.type==='auth_success'?(e.action==='logout'?'所选服务商已登出':'登录成功，可选择模型'):e.error||'登录已取消';renderChat()}}
function profileLocked(){return !!(agent.busy||agent.preparing||agent.connecting||agent.profileUpdating||profileSaving)}
function activeAdapterId(){return typeof agent.runtime?.activeAdapter==='string'?agent.runtime.activeAdapter:agent.runtime?.activeAdapter?.id||agentProfile?.config?.adapter||'pi'}
function assertProfileEditable(){if(profileLocked())throw Error('请等候目前 Agent 操作完成，再变更设置')}
function setProfileData(data){agentProfile=data;agentProfileDraft=JSON.parse(JSON.stringify(data.config));renderAgentSettings()}
async function openAgentSettings(){if(!$('settingsDialog').open)$('settingsDialog').showModal();renderAgentSettings();if(!isTauri()){$('settingsError').textContent='请在桌面版管理本机 Agent 套件。';return}if(profileSaving)return;try{const data=await agent.profile();if(!agentProfileDraft)setProfileData(data);else{agentProfile=data;renderAgentSettings()}}catch(error){$('settingsError').textContent=error.message||String(error)}}
function renderAgentSettings(){
 const locked=profileLocked(),adapterId=activeAdapterId(),pi=adapterId==='pi';
 $('connectPi').disabled=locked;$('openLogin').disabled=locked||!pi;$('piModel').disabled=locked||!agent.connected||!agent.models.length;$('useAgentModel').disabled=locked||!agent.connected||!agent.models.length;
 $('adapterAccountNote').textContent=pi?'帐户凭证由 Agent 管理，模型服务商与 Agent 执行器分开设置。':adapterId==='codex'?'Codex CLI · ACP。使用本机 Codex 帐户，登录请在终端执行 codex login。模型与推理强度由 Codex 回报。':adapterId==='agy'?'Antigravity CLI（agy · ACP）。使用本机 Google / Gemini 帐户，登录请在终端执行 agy acp --login。模型清单以 agy 回报为准。':'此执行器未提供工作台帐户登录界面；请依套件说明配置帐户。模型清单以执行器回报为准。';
 const adapters=agentProfile?.adapters||[{id:'pi',name:'Pi'},{id:'codex',name:'Codex CLI · ACP'},{id:'agy',name:'Antigravity CLI (agy · ACP)'}];
 for(const select of [$('agentAdapter'),$('agentHarnessQuick')].filter(Boolean)){
  select.replaceChildren();
  for(const adapter of adapters){const option=el('option',adapter.name||adapter.id);option.value=adapter.id;select.append(option)}
  if(agentProfileDraft?.adapter&&!adapters.some(a=>a.id===agentProfileDraft.adapter)){const option=el('option',agentProfileDraft.adapter+' · 不可用');option.value=agentProfileDraft.adapter;select.append(option)}
  select.value=agentProfileDraft?.adapter||adapterId||'codex';
  select.disabled=locked||!agentProfileDraft;
 }
 if($('switchHarnessBtn'))$('switchHarnessBtn').disabled=locked||!agentProfileDraft;
 const packages=agentProfileDraft?.packages||[],pageCount=Math.max(1,Math.ceil(packages.length/3));agentPackagePage=Math.min(agentPackagePage,pageCount-1);const list=$('agentPackageList');list.replaceChildren();
 if(!packages.length)list.append(el('p','尚未加入本机能力套件。','settings-note'));
 for(const pkg of packages.slice(agentPackagePage*3,agentPackagePage*3+3)){const info=agentProfile?.packages?.find(p=>p.id===pkg.id||p.path===pkg.path),row=el('div',undefined,'settings-package'),toggle=el('input');toggle.type='checkbox';toggle.checked=pkg.enabled!==false;toggle.disabled=locked;toggle.setAttribute('aria-label','启用 '+(info?.name||pkg.path));toggle.onchange=()=>{if(profileLocked()){toggle.checked=pkg.enabled!==false;return}pkg.enabled=toggle.checked;renderAgentSettings()};const copy=el('div',undefined,'settings-package-copy'),name=el('strong',(info?.name||pkg.id||'本机套件')+(info?.version?' · '+info.version:'')),path=el('small',pkg.path);path.title=pkg.path;copy.append(name,path);const remove=btn('移除',()=>{assertProfileEditable();agentProfileDraft.packages=packages.filter(p=>p!==pkg);renderAgentSettings()});remove.disabled=locked;row.append(toggle,copy,remove);list.append(row)}
 $('agentPackagePage').textContent=`${agentPackagePage+1} / ${pageCount} · ${packages.length} 个套件`;$('agentPackagePrev').disabled=agentPackagePage===0;$('agentPackageNext').disabled=agentPackagePage>=pageCount-1;
 $('addAgentPackage').disabled=locked||!agentProfileDraft;$('applyAgentProfile').disabled=locked||!agentProfileDraft;
 const runtime=agent.runtime,skills=runtime?.skills||[],names=skills.map(s=>s.name).filter(Boolean),adapter=runtime?.activeAdapter;
 const autoAdoptInput=$('allowAutoAdoptScheme'),autoAdoptNote=$('autoAdoptSchemeNote');
 if(autoAdoptInput){autoAdoptInput.checked=allowAutoAdoptScheme;autoAdoptInput.disabled=locked;}
 if(autoAdoptNote)autoAdoptNote.textContent=allowAutoAdoptScheme?'已开启：Agent 修正并编译通过候选方案后会直接执行 adopt_purpose_scheme，无需每次 /allow。':'已关闭（默认）：Agent 请求采用方案时会于对话区与输入框上方暂停等候批准；超过 5 分钟未回应会显示「审批逾时」，不会覆写正式方案。';
 $('agentRuntimeSummary').textContent=runtime?`${agent.connected?'目前':'上次'}载入：${typeof adapter==='object'?adapter.name||adapter.id:adapter||'Agent'} · ${skills.length} 个 skill · ${runtime.extensions?.length||0} 个 extension${names.length?'（'+names.slice(0,4).join('、')+(names.length>4?'…':'')+'）':''}。列出表示已发现；实际读取依各回合记录。`:'尚未取得 Agent 载入清单。';
 $('agentRuntimeSummary').title=runtime?JSON.stringify({adapter:runtime.activeAdapter,skills:skills.map(s=>({name:s.name,path:s.filePath,packageId:s.packageId})),manifestHash:runtime.manifestHash},null,2):'';
 const dirty=!!agentProfileDraft&&JSON.stringify(agentProfileDraft)!==JSON.stringify(agentProfile?.config),pending=!!agentProfile&&(runtime?.manifestHash!==agentProfile.manifestHash||activeAdapterId()!==agentProfile.config.adapter);
 $('agentProfileState').textContent=profileSaving?'正在保存设置…':!agentProfile?'尚未读取 Agent 设置':dirty?'设置已修改 · 待套用':pending?'设置已保存 · 待重新连接':'设置与目前 Agent 一致';
 const diagnostics=agentProfile?.diagnostics||[];if(diagnostics.length){const detail=diagnostics.map(d=>typeof d==='string'?d:d.message||d.code||JSON.stringify(d)).join('\n');$('agentProfileState').textContent+=' · '+diagnostics.length+' 项诊断：'+detail.split('\n')[0].slice(0,120);$('agentProfileState').title=detail}else $('agentProfileState').removeAttribute('title');
}
async function saveAgentSettings({reconnect=false,packagePath=null}={}){
 assertProfileEditable();if(!agentProfileDraft)throw Error('尚未读取 Agent 设置');
 let config=JSON.parse(JSON.stringify(agentProfileDraft));if(packagePath){const picked=typeof packagePath==='string'?{path:packagePath,id:crypto.randomUUID()}:packagePath;if(config.packages.some(p=>p.path===picked.path||p.id===picked.id))throw Error('此套件或文件夹已加入');config.packages.push({id:picked.id,path:picked.path,enabled:true})}
 profileSaving=true;renderAgentSettings();try{setProfileData(await agent.saveProfile(config));if(reconnect)await agent.connect();$('settingsError').textContent=''}catch(error){$('settingsError').textContent=error.message||String(error)}finally{profileSaving=false;renderChat()}
}

const builtinChatCommands=[
 ['/help','查看可用命令'],['/harness','查看或切换执行器（agy / codex / pi）'],['/harness agy','切换执行器为 Antigravity CLI (agy)'],['/harness codex','切换执行器为 Codex CLI'],['/harness pi','切换执行器为 Pi'],['/goal','建立或管理持续目标'],['/goal pause','暂停目前目标'],['/goal resume','恢复目前目标'],['/goal clear','清除目前目标'],['/fast','切换快速模式（由目前 Agent 执行器处理）'],['/model','选择模型'],['/new','重开 Agent 对话'],['/stop','停止目前回合'],['/login','登录模型服务'],['/logout','登出模型服务'],['/allow','允许本次操作'],['/deny','拒绝本次操作']
];
let commandSuggestionIndex=-1;
function commandSuggestionEntries(){
 const dynamic=(agent.availableCommands||[]).map(item=>{const name=typeof item==='string'?item:item?.name;return name?['/'+String(name).replace(/^\//,''),item.description||item.title||'执行器命令']:null}).filter(Boolean);
 const seen=new Set(),entries=[];for(const [value,label] of [...builtinChatCommands,...dynamic])if(!seen.has(value)){seen.add(value);entries.push({value,label});}return entries;
}
function renderCommandSuggestions(){
 const box=$('commandSuggestions'),input=$('chatInput');if(!box||!input)return;
 const raw=input.value,trimmed=raw.trimStart();if(!trimmed.startsWith('/')){box.hidden=true;commandSuggestionIndex=-1;return;}
 const token=trimmed.split(/\s+/,1)[0].toLowerCase(),hasSpace=/^\/\S+\s/.test(trimmed);
 const query=hasSpace?trimmed.toLowerCase():token;
 let entries=commandSuggestionEntries().filter(item=>item.value.toLowerCase().startsWith(query));
 if(hasSpace&&token==='/goal')entries=commandSuggestionEntries().filter(item=>item.value.toLowerCase().startsWith('/goal '));
 if(!entries.length){box.hidden=true;commandSuggestionIndex=-1;return;}
 commandSuggestionIndex=Math.max(0,Math.min(commandSuggestionIndex,entries.length-1));box.replaceChildren();
 entries.slice(0,8).forEach((item,index)=>{const button=el('button',undefined,'command-suggestion');button.type='button';button.setAttribute('role','option');button.setAttribute('aria-selected',String(index===commandSuggestionIndex));button.append(el('code',item.value),el('span',item.label));button.onmousedown=event=>{event.preventDefault();chooseCommandSuggestion(item)};box.append(button)});box.hidden=false;
}
function chooseCommandSuggestion(item){const input=$('chatInput');if(!input)return;input.value=item.value+(item.value==='/goal'?' ':'');input.focus();input.setSelectionRange(input.value.length,input.value.length);commandSuggestionIndex=-1;renderCommandSuggestions();}

function renderChat(){if(!agent.busy&&roleEnabledInDom()&&agent.role?.()!==activeAgentRole)agent.setRole(activeAgentRole);renderAgentRoleBar();chatArtifacts.syncEpoch(project.epoch);inquiryView?.syncLocalReply();renderCommandSuggestions();chatSheets.syncEpoch(project.epoch);const hostPermissionRequests=agent.hostPermissionSnapshot?.()||[];const splitByRole=roleEnabledInDom()||hasExplicitAgentRole();const signature=JSON.stringify([project.epoch,project.data.chat,agent.permissionRequest,hostPermissionRequests,agent.goal,splitByRole?activeAgentRole:'all']);if(signature!==lastChat){lastChat=signature;const box=$('messages');box.replaceChildren();const visibleEntries=[];for(const [sourceChatIndex,m] of (project.data.chat||[]).entries()){if(!splitByRole||(m.agentRole||'ontology')===activeAgentRole)visibleEntries.push([sourceChatIndex,m]);}if(!visibleEntries.length){const welcome=el('div',undefined,'chat-welcome');if(splitByRole){const desc=roleDescriptor(activeAgentRole);welcome.classList.add('is-role-welcome');welcome.dataset.agentRole=activeAgentRole;welcome.append(createRoleMascot(activeAgentRole,{size:56,compact:false}),el('h3',`${desc.nickname} · ${desc.label}`),el('p',activeAgentRole==='ontology'?'先和我对齐「要检什么、哪里算合格、哪些算缺陷」，整理成共同理解与待咨询清单；定版后一键交给算法实作。':'我会依已定案本体设计算子流程、撰写实算程序、压缩单件耗时并跑全图集回归验证。/help 查看命令。'))}else{welcome.append(el('span','✦'),el('h3','把工件与问题，\n指给我看。'),el('p','在画板圈出对象、标记关系，直接询问想确认的事情。Agent 会分析前提、提出方案并保留图像依据。/help 查看帐户与模型命令。'))}box.append(welcome)}for(const [sourceChatIndex,m] of visibleEntries){const row=el('div',undefined,'message '+m.role);const msgRole=m.agentRole==='algorithm'?'algorithm':m.agentRole==='ontology'?'ontology':(splitByRole?activeAgentRole:null);if(msgRole)row.dataset.agentRole=msgRole;const activity=m.role==='system'&&m.agentActivity?renderAgentActivity(m):null;const content=m.role==='assistant'?renderAgentMessage(m,{sourceChatIndex,sourceMessageAt:m.at}):activity||el('div',m.text,'text');if(m.role==='system'&&activity)row.classList.add('activity-message');const who=el('span',undefined,'who');if(m.role==='assistant'&&msgRole){const desc=roleDescriptor(msgRole);who.classList.add('has-role-mascot');who.append(createRoleMascot(msgRole,{size:18,compact:true}),document.createTextNode(` ${desc.nickname} · ${desc.label}`))}else{who.textContent={user:'你',assistant:'Agent',system:activity?'':'系统 · 工具记录'}[m.role]||'记录'}row.append(who,content);if(m.attachments?.length)row.append(visualAgent.renderAttachments(m));box.append(row)}
 if(agent.goal?.status==='active'){
  const controls=el('div',undefined,'message system');
  controls.append(el('span','目标执行中 · '+agent.goal.objective));
  for(const [label,command]of [['暂停目标','/goal pause'],['清除目标','/goal clear']]){
   const button=el('button',label);button.type='button';
   button.onclick=()=>guard(()=>agent.command(command));controls.append(button);
  }
  box.append(controls);
 }
 if(agent.permissionRequest){
  const controls=el('div',undefined,'message system');
  const label=agent.runtime?.activeAdapter?.name||agent.runtime?.activeAdapter?.id||'执行器';
  controls.append(el('span',`${label} 请求额外操作授权`));
  for(const [label,command]of [['允许这次操作','/allow'],['拒绝','/deny']]){
   const button=el('button',label);button.type='button';
   button.onclick=()=>guard(()=>agent.command(command));controls.append(button);
  }
  box.append(controls);
 }
 for(const request of hostPermissionRequests){
  const controls=el('div',undefined,'message system');
  controls.append(el('span',`Agent 请求${request.reason||'高风险操作'}${request.tool?`（${request.tool}）`:''}`));
  const allowOnce=el('button','允许这次操作');allowOnce.type='button';
  allowOnce.onclick=()=>guard(()=>agent.resolveHostPermission(request.id,true));controls.append(allowOnce);
  if(request.tool==='adopt_purpose_scheme'){
   const allowAlways=el('button','允许并开启自动采用');allowAlways.type='button';
   allowAlways.onclick=()=>{setAutoAdoptSchemePreference(true);guard(()=>agent.resolveHostPermission(request.id,true))};
   controls.append(allowAlways);
  }
  const denyBtn=el('button','拒绝');denyBtn.type='button';
  denyBtn.onclick=()=>guard(()=>agent.resolveHostPermission(request.id,false));controls.append(denyBtn);
  box.append(controls);
 }
 box.scrollTop=box.scrollHeight}const select=$('piModel'),value=select.value;select.replaceChildren();for(const m of agent.models){const o=el('option',m.provider+' / '+m.id);o.value=JSON.stringify([m.provider,m.id]);select.append(o)}select.value=value||JSON.stringify([agent.provider,agent.model]);if(!select.value&&agent.model)select.value=JSON.stringify([agent.provider,agent.model]);const adapterName=agent.runtime?.activeAdapter?.name||agent.runtime?.activeAdapter?.id||'Agent';const connBtn=$('connectionStatus');connBtn.textContent=agent.connected?(agent.model?adapterName+' · '+agent.provider+' / '+agent.model:adapterName+' 已连接 · 请配置模型'):adapterName+' 尚未连接 · 设置';connBtn.classList.toggle('connected',agent.connected);connBtn.dataset.harness=agent.runtime?.activeAdapter?.id||'';connBtn.title=agent.connected?`当前执行器：${adapterName}（点击切换执行器或模型）`:`当前执行器：${adapterName}，尚未连接（点击打开设置）`;$('piDetails').textContent=`Agent 执行：${adapterName}；模型服务：${agent.provider||'尚未选择'}；模型：${agent.model||'尚未选择'}。`;renderAgentSettings();renderApprovalBanner(hostPermissionRequests);const hostApprovalPending=hostPermissionRequests.length>0;const busyOtherRole=Boolean(agent.busy&&splitByRole&&agent.turnRole!=='all'&&agent.turnRole!==activeAgentRole);$('sendChat').disabled=profileSaving||!!agent.profileUpdating;$('sendChat').hidden=agent.busy&&!hostApprovalPending;$('stopChat').hidden=!agent.busy;$('chatInput').disabled=agent.busy&&!hostApprovalPending;$('shareImage').disabled=agent.busy;const reference=currentToolReference();$('quotedContext').hidden=!reference;$('quotedContextLabel').textContent=reference?.kind==='program_flow'?`流程引用：${reference.title} · ${reference.graph?.nodes.length||0} 个节点`:reference?.kind==='chat_sheet'?`引用：${reference.title}${reference.selection?' · 选取范围':' · 完整表格'}`:reference?.kind==='visual_inquiry'?`画板 r${reference.revision} · ${reference.snapshot?.items.length||0} 张图与标注`:reference?`引用：${reference.toolName} · 参数快照${reference.context?.pending?'（尚未算完）':''}`:'';const runningDesc=busyOtherRole?roleDescriptor(agent.turnRole):null;$('chatScope').textContent=busyOtherRole?`${runningDesc?.nickname||'另一角色'}（${runningDesc?.label||agent.turnRole}）正在执行任务；完成或按停止后即可发送`:reference?.kind==='program_flow'?'传送完整流程结构、作用范围与当时工件状态':reference?.kind==='chat_sheet'?'传送表格来源与引用数据':reference?.kind==='visual_inquiry'?'传送问询画板＋每张图片与标注':$('shareImage').checked?'目前图像＋可读资料＋工作上下文':'文字、可读资料与工作上下文'}
async function sendChat(e){e.preventDefault();if(profileSaving||agent.profileUpdating){status('Agent 设置正在保存，输入已保留');return}const text=$('chatInput').value.trim();if(!text)return;if(await agent.command(text)){$('chatInput').value='';roleDrafts[activeAgentRole]='';roleQuotedTexts[activeAgentRole]='';return}if(agent.busy){const busyOtherRole=(roleEnabledInDom()||hasExplicitAgentRole())&&agent.turnRole!=='all'&&agent.turnRole!==activeAgentRole;status(busyOtherRole?`${roleDescriptor(agent.turnRole)?.nickname||'另一角色'} 正在执行，请等候完成或按停止。`:'Agent 正在等候批准；请使用批准按钮或 /allow、/deny。');return}if(!agent.connected||!agent.model){openAgentSettings();status('输入已保留，请先连接 Agent 并选择可用模型');return}if((roleEnabledInDom()||hasExplicitAgentRole())&&agent.role?.()!==activeAgentRole)agent.setRole(activeAgentRole);roleDrafts[activeAgentRole]='';roleQuotedTexts[activeAgentRole]='';if(!quotedToolReference&&inquiryView.opened&&!inquiryView.historicalSnapshot){const snapshot=inquiryView.snapshot();if(snapshot?.items.length)quotedToolReference={kind:'visual_inquiry',boardId:snapshot.id,revision:snapshot.revision,snapshot,epoch:project.epoch};}let image=null;if(currentToolReference()?.kind!=='visual_inquiry'&&$('shareImage').checked&&project.image){const raster=project.pixels.get(project.image.id),c=document.createElement('canvas'),s=Math.min(1,1280/Math.max(raster.width,raster.height));c.width=Math.round(raster.width*s);c.height=Math.round(raster.height*s);c.getContext('2d').drawImage(raster.image,0,0,c.width,c.height);image=c.toDataURL('image/png')}await agent.send(text,image);$('chatInput').value='';quotedToolReference=null;renderChat()}
$('next').onclick=()=>guard(next);$('back').onclick=()=>guard(()=>go(page-1));$('importFiles').onclick=()=>guard(()=>importImages(false));$('importFolder').onclick=()=>guard(()=>importImages(true));$('openProject').onclick=()=>guard(openProject);$('saveProject').onclick=()=>guard(saveProject);$('exportProject').onclick=()=>guard(exportProject);$('newProject').onclick=async()=>{if(project.dirty&&!await confirmAction('目前项目有未保存的修改。新建项目会取代目前画面；请先保存需要保留的内容。',{title:'确认新建项目',confirmLabel:'新建项目'}))return;inquiryView.close();algorithmView.close();quotedToolReference=null;roleDrafts.ontology='';roleDrafts.algorithm='';roleQuotedTexts.ontology='';roleQuotedTexts.algorithm='';lastAgentRoleBar='';agent.reset();project.newProject();openedProjectTitle='';historyLocation={path:null,projectId:null};historySaveError='';sessionRecovery.acceptProject(JSON.parse(project.serialize()));document.getElementById('projectLoadNotice')?.remove();selectedTargetId=wf().workpiece.id;activeCheckId=null;page=6;referencePage=targetPage=checkPage=resultPage=0;board.imageId=null;render()};
for(const id of ['browserImages','browserFolder'])$(id).onchange=e=>guard(async()=>{const allFiles=[...e.target.files],files=allFiles.filter(f=>f.type.startsWith('image/')||/\.(png|jpe?g|bmp|webp)$/i.test(f.name));if(files.length>100||files.reduce((n,f)=>n+f.size,0)>128*1024*1024)throw Error('一次最多 100 张、128 MB');const data=[];for(const f of files)data.push({name:f.name,sourcePath:f.webkitRelativePath||f.name,sourceRelativePath:f.webkitRelativePath||f.name,dataUrl:await readData(f)});const isFolder=id==='browserFolder';const folderName=isFolder?(files[0]?.webkitRelativePath||'图片文件夹').split('/')[0]:'图片';const choice=isFolder?await folderImportPrompt(folderName):'agent';if(choice!=='cancel')await addImages(data,allFiles.map(f=>({path:f.webkitRelativePath||f.name,kind:'file'})),{showManager:choice==='agent',folderClassification:choice==='classify',autoAnalyze:choice==='agent'});e.target.value=''});

$('browserProject').onchange=e=>guard(async()=>{const f=e.target.files[0];if(f){if(f.size>220*1024*1024)throw Error('项目超过 220 MB');await loadProject(await f.text())}e.target.value=''});
$('drawRect').onclick=()=>board.setMode('rect');$('drawPen').onclick=()=>board.setMode('pen');$('editShape').onclick=()=>board.setMode('view');$('undo').onclick=()=>{board.cancel();project.undo()};$('zoomOut').onclick=()=>board.zoom(.8);$('zoomIn').onclick=()=>board.zoom(1.25);$('zoomFit').onclick=()=>board.fit();$('zoomActual').onclick=()=>board.zoom(1/board.scale);
$('profileForm').onsubmit=e=>{e.preventDefault();guard(async()=>{try{const id=$('profileForm').dataset.id||undefined,old=wf().profiles.find(p=>p.id===id),sx=num('scaleX'),sy=num('scaleY');if((sx===null)!==(sy===null))throw Error('请同时填写双轴实测比例，或两者留空');const calibration=sx!==null?{mmPerPixelX:sx,mmPerPixelY:sy,source:$('calibrationSource').value.trim(),verified:$('calibrationVerified').checked,width:project.image.width,height:project.image.height}:null;if($('calibrationVerified').checked&&!calibration)throw Error('没有实测比例，不能确认标定');const p=project.setProfile({name:$('profileName').value.trim(),pixelSizeUm:num('pixelPitch'),magnification:num('magnification'),workingDistanceMm:num('workingDistance'),binningX:num('binningX')??1,binningY:num('binningY')??1,resampleX:num('resampleX')??1,resampleY:num('resampleY')??1,cropX:num('cropX')??0,cropY:num('cropY')??0,width:project.image.width,height:project.image.height,calibration},id);if(project.image.profileId!==p.id)project.assignProfile(project.image.id,p.id);if(canvasProfileTarget){const {boardId,sourceId}=canvasProfileTarget,source=project.ensureInquiry().boards.find(b=>b.id===boardId)?.projectSpaces?.sources.find(x=>x.id===sourceId);if(source){for(const imageId of source.imageIds)project.assignProfile(imageId,p.id);project.updateCanvasSpace(boardId,sourceId,{profileId:p.id});}canvasProfileTarget=null;}$('profileDialog').close();render();status('成像配置已保存；请核对适用图片与尺度状态')}catch(err){$('profileError').textContent=err.message}})};
$('calibrationForm').onsubmit=e=>{e.preventDefault();guard(()=>{ensureProfile();const p=profile();project.setProfile({...p,calibration:{knownMm:num('knownLength'),pixels:calibrationLine.pixels,source:$('knownSource').value.trim(),verified:true,width:project.image.width,height:project.image.height}},p.id);$('calibrationDialog').close();status('实测等向比例已保存；变更光学配置后需重新确认')})};
$('refPrev').onclick=()=>{referenceTextPage--;renderReferencePreview()};$('refNext').onclick=()=>{referenceTextPage++;renderReferencePreview()};$('refOpen').onclick=()=>guard(async()=>{const r=wf().references.find(r=>r.id===referenceId);if(isTauri())await invoke('open_reference',{dataUrl:r.dataURL||r.dataUrl,name:r.name});else{const a=el('a');a.href=r.dataURL||r.dataUrl;a.download=r.name;a.click()}});$('referenceSave').onclick=()=>guard(()=>{project.updateReference(referenceId,{note:$('referenceNote').value.trim(),association:$('referenceApplies').checked?'CONFIRMED':'PENDING',targetId:$('referenceApplies').checked?wf().workpiece.id:null});$('referenceDialog').close()});
$('partForm').onsubmit=e=>{e.preventDefault();guard(()=>{const patch={name:$('partName').value.trim(),description:$('partDescription').value.trim()};if(!patch.name)throw Error('请命名部件');const p=editingPart?project.setPart(editingPart,patch):project.addPart(patch);selectedTargetId=p.id;targetPage=Math.floor((wf().parts.findIndex(x=>x.id===p.id)+1)/2);$('partDialog').close();render();if(!project.getRegion(p.id))board.setMode('rect')})};
$('relationForm').onsubmit=e=>{e.preventDefault();guard(()=>{const from=$('relationFrom').value,to=$('relationTo').value;if(from===to)throw Error('请选择两个不同对象');const type=$('relationType').value;if(wf().relations.some(r=>r.from===from&&r.to===to&&r.type===type))throw Error('此关系已存在');project.setRelations([...wf().relations,{id:crypto.randomUUID(),from,to,type,note:$('relationNote').value.trim(),source:'human'}]);renderRelations();$('relationNote').value=''})};
$('checkKind').onchange=checkKindFields;$('checkForm').onsubmit=e=>{e.preventDefault();guard(()=>{try{const a={name:$('checkName').value.trim(),kind:$('checkKind').value,targetId:$('checkTarget').value,referenceId:$('checkOther').value,unit:$('checkUnit').value==='bool'?'boolean':$('checkUnit').value,min:num('checkMin'),max:num('checkMax'),expected:$('checkPresence').value==='true',basis:$('checkBasis').value.trim()};if(!a.name)throw Error('请命名检查项');const c=editingCheck?project.updateCheck(editingCheck,a):project.addCheck(a);activeCheckId=c.id;checkPage=Math.floor(wf().checks.findIndex(x=>x.id===c.id)/2);$('checkDialog').close();render();status('检查项已保存，请为实例补人工答案与原因')}catch(err){$('checkError').textContent=err.message}})};
$('labelCheck').onchange=metadataLabel;$('metadataForm').onsubmit=e=>{e.preventDefault();guard(()=>{const i=project.data.images.find(i=>i.id===editingImage);if(!$('imageName').value.trim())throw Error('图片名称不能空白');project.change('image_metadata_edited',()=>{i.name=$('imageName').value.trim()},{recipe:false});if($('imageProfile').value&&$('imageProfile').value!==i.profileId)project.assignProfile(i.id,$('imageProfile').value);const cid=$('labelCheck').value,label={status:$('expected').value,reason:$('labelReason').value.trim()};if(cid){if(label.status)project.setLabel(i.id,cid,label);else project.clearLabel(i.id,cid)}else if(label.status!=='preserve-existing')project.setImageExpectedClassification(i.id,label.status.startsWith('category:')?{categoryId:label.status.slice(9),reason:label.reason}:label);$('metadataDialog').close();render()})};
$('board').addEventListener('contextmenu',e=>{if(![3,4].includes(page)||working)return;e.preventDefault();const menu=$('contextMenu');menu.hidden=false;menu.style.left=Math.min(e.clientX,innerWidth-220)+'px';menu.style.top=Math.min(e.clientY,innerHeight-145)+'px'});document.addEventListener('pointerdown',e=>{if(!$('contextMenu').contains(e.target))$('contextMenu').hidden=true});$('contextNote').onclick=()=>{openTargetNote();$('contextMenu').hidden=true};$('contextRedraw').onclick=()=>{board.setMode('rect');$('contextMenu').hidden=true};$('contextDelete').onclick=()=>guard(()=>{project.removeRegion(selectedTargetId);$('contextMenu').hidden=true;board.setMode('rect')});$('noteForm').onsubmit=e=>{e.preventDefault();guard(()=>{const patch={description:$('objectNote').value.trim()};if(selectedTargetId===wf().workpiece.id)project.setWorkpiece(patch);else project.setPart(selectedTargetId,patch);$('noteDialog').close()})};
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>$(b.dataset.close).close();$('connectionStatus').onclick=()=>guard(openAgentSettings);$('connectPi').onclick=()=>guard(async()=>{assertProfileEditable();if(!isTauri())throw Error('请在桌面版连接 Agent');if(agentProfileDraft&&JSON.stringify(agentProfileDraft)!==JSON.stringify(agentProfile?.config))throw Error('请先在能力套件分页套用修改');try{await agent.connect();$('settingsError').textContent='Agent 已连接。'}catch(error){$('settingsError').textContent=error.message}});$('openLogin').onclick=()=>guard(()=>openAuth('/login'));
let lastApprovalBanner='';
function renderApprovalBanner(hostPermissionRequests=[]){
 const banner=$('agentApprovalBanner');if(!banner)return;
 const proposal=project.data.pendingPurposeScheme||null;
 const signature=JSON.stringify([project.epoch,hostPermissionRequests,agent.permissionRequest||null,proposal?.proposalId||null,proposal?.compilation?.schemeFingerprint||null,allowAutoAdoptScheme]);
 if(signature===lastApprovalBanner)return;
 lastApprovalBanner=signature;
 banner.replaceChildren();
 const active=hostPermissionRequests[0]||null;
 if(active){
  banner.hidden=false;banner.dataset.mode='permission';
  banner.append(el('strong','等待你批准操作'+(active.tool?`（${active.tool}）`:'')),el('p',`Agent 请求${active.reason||'高风险操作'}；未确认前不会修改正式方案。`));
  const actions=el('div',undefined,'approval-banner-actions');
  actions.append(btn('允许这次操作',()=>guard(()=>agent.resolveHostPermission(active.id,true)),'primary'));
  if(active.tool==='adopt_purpose_scheme')actions.append(btn('允许并开启自动采用',()=>{setAutoAdoptSchemePreference(true);guard(()=>agent.resolveHostPermission(active.id,true))}));
  actions.append(btn('拒绝',()=>guard(()=>agent.resolveHostPermission(active.id,false)),'danger'));
  banner.append(actions);
  return;
 }
 if(agent.permissionRequest){
  banner.hidden=false;banner.dataset.mode='permission';
  banner.append(el('strong','执行器请求授权'),el('p','请确认是否允许目前执行器进行外部操作。'));
  const actions=el('div',undefined,'approval-banner-actions');
  actions.append(btn('允许这次操作',()=>guard(()=>agent.command('/allow')),'primary'),btn('拒绝',()=>guard(()=>agent.command('/deny')),'danger'));
  banner.append(actions);
  return;
 }
 if(proposal){
  banner.hidden=false;banner.dataset.mode='proposal';
  const fp=proposal.compilation?.schemeFingerprint?.slice(0,12)||'未知';
  const enabledCount=(proposal.scheme?.operatorGraph?.nodes||[]).filter(n=>n&&!n.disabled).length;
  banner.append(el('strong',`待审候选方案（指纹 ${fp}）`),el('p',`已保存为候选（${enabledCount} 个启用节点），正式方案尚未替换；采用后才能生效并重跑全图集。`));
  const actions=el('div',undefined,'approval-banner-actions');
  actions.append(
   btn('立即采用候选方案',()=>guard(()=>{const res=project.adoptPurposeSchemeProposal(proposal.proposalId);render();status(`已采用候选方案（指纹 ${res.schemeFingerprint?.slice(0,12)||fp}）`)}),'primary'),
   btn('查看方案',()=>purposeWorkspaceView?.open()),
   btn('拒绝候选',()=>guard(()=>{project.rejectPurposeSchemeProposal(proposal.proposalId);render();status('已拒绝待审候选方案')})),
   btn(allowAutoAdoptScheme?'自动采用：已开启':'设置自动采用',()=>openAgentSettings())
  );
  banner.append(actions);
  return;
 }
 banner.hidden=true;delete banner.dataset.mode;
}
function selectSettingsTab(packages){$('settingsAccount').hidden=packages;$('settingsPackages').hidden=!packages;$('settingsAccountTab').setAttribute('aria-selected',String(!packages));$('settingsPackagesTab').setAttribute('aria-selected',String(packages));}
$('settingsAccountTab').onclick=()=>selectSettingsTab(false);$('settingsPackagesTab').onclick=()=>selectSettingsTab(true);
$('allowAutoAdoptScheme')?.addEventListener('change',event=>{if(profileLocked()){event.target.checked=allowAutoAdoptScheme;return}setAutoAdoptSchemePreference(event.target.checked)});
$('agentAdapter').onchange=()=>{if(profileLocked())return renderAgentSettings();agentProfileDraft.adapter=$('agentAdapter').value;renderAgentSettings()};
if($('agentHarnessQuick'))$('agentHarnessQuick').onchange=()=>{if(profileLocked())return renderAgentSettings();agentProfileDraft.adapter=$('agentHarnessQuick').value;renderAgentSettings()};
if($('switchHarnessBtn'))$('switchHarnessBtn').onclick=()=>guard(()=>saveAgentSettings({reconnect:true}));
$('agentPackagePrev').onclick=()=>{agentPackagePage--;renderAgentSettings()};$('agentPackageNext').onclick=()=>{agentPackagePage++;renderAgentSettings()};
$('addAgentPackage').onclick=()=>guard(async()=>{assertProfileEditable();const path=await invoke('pick_agent_package');if(path)await saveAgentSettings({packagePath:path})});
$('applyAgentProfile').onclick=()=>guard(()=>saveAgentSettings({reconnect:true}));
$('settingsForm').onsubmit=e=>{e.preventDefault();guard(async()=>{try{assertProfileEditable();if(!$('piModel').value)throw Error('请先登录或选择可用模型');const [provider,modelId]=JSON.parse($('piModel').value);await agent.setModel(provider,modelId);$('settingsDialog').close();agent.record('system','目前模型：'+provider+' / '+modelId)}catch(err){$('settingsError').textContent=err.message}})};
$('beginAuth').onclick=()=>guard(async()=>{if(!$('authProvider').value)throw Error('请选择服务商');$('authStatus').textContent='正在开始专用认证流程…';await agent.wire({type:'auth_login',provider:$('authProvider').value,authType:$('authMethod').value})});$('logoutAuth').onclick=()=>guard(async()=>{if(!$('authProvider').value)throw Error('请选择服务商');if(!confirm('登出所选服务商？该服务商模型将无法使用，需重新登录。'))return;await agent.wire({type:'auth_logout',provider:$('authProvider').value})});$('authOpenUrl').onclick=()=>guard(()=>{if(!authUrl)throw Error('登录网址已过期');if(!isTauri())throw Error('请使用桌面版打开认证');return invoke('open_auth_url',{url:authUrl})});$('authReplyForm').onsubmit=e=>{e.preventDefault();guard(async()=>{if(!authPrompt)throw Error('登录输入已过期');const id=authPrompt.id,value=$('authReply').value;$('authReply').value='';await agent.wire({type:'auth_reply',id,value})})};$('cancelAuth').onclick=()=>guard(async()=>{if(agent.connected)await agent.wire({type:'auth_cancel'});authPrompt=null;authUrl=null;$('authReply').value='';$('authDialog').close()});
if($('roleTabOntology'))$('roleTabOntology').onclick=()=>switchAgentRole('ontology',{announce:true});if($('roleTabAlgorithm'))$('roleTabAlgorithm').onclick=()=>switchAgentRole('algorithm',{announce:true});if($('agentRoleHandoff'))$('agentRoleHandoff').onclick=()=>guard(()=>handleRoleHandoff());$('clearQuote').onclick=()=>{quotedToolReference=null;renderChat()};$('chatForm').onsubmit=e=>guard(()=>sendChat(e));$('stopChat').onclick=()=>{inspectionAbortController?.abort();agent.stop();agent.record('system','已停止后续工具调用，已完成操作可撤销。')};$('shareImage').onchange=renderChat;$('chatInput').oninput=()=>{roleDrafts[activeAgentRole]=$('chatInput').value;renderCommandSuggestions()};$('chatInput').onkeydown=e=>{const box=$('commandSuggestions'),visible=box&&!box.hidden,items=box?.querySelectorAll('.command-suggestion')||[];if(visible&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();commandSuggestionIndex=(commandSuggestionIndex+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;items.forEach((item,index)=>item.setAttribute('aria-selected',String(index===commandSuggestionIndex)));return}const selectedValue=items[commandSuggestionIndex]?.querySelector('code')?.textContent||'',input=$('chatInput');const exactCommand=input.value.trim()===selectedValue||input.value.trim().startsWith(selectedValue+' ');if(visible&&(e.key==='Tab'||(e.key==='Enter'&&!exactCommand&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey))&&commandSuggestionIndex>=0){e.preventDefault();const item=commandSuggestionEntries().find(item=>item.value===selectedValue);if(item)chooseCommandSuggestion(item);return}if(e.key==='Escape'&&visible){e.preventDefault();box.hidden=true;return}if(e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();e.stopPropagation();$('chatForm').requestSubmit();return}if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();$('chatForm').requestSubmit()}};document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('#chatForm')){$('commandSuggestions')?.setAttribute('hidden','')}});
window.addEventListener('keydown',e=>{if(e.defaultPrevented||closing)return;const typing=/INPUT|TEXTAREA|SELECT/.test(e.target.tagName);if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();guard(saveProject)}if(inquiryView.opened&&e.target.closest?.('.visual-inquiry-panel'))return;if(typing||document.querySelector('dialog[open]')||working)return;if(['ArrowLeft','ArrowRight'].includes(e.key)&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!board.drag&&!board.pen.length){e.preventDefault();imageStrip.step(e.key==='ArrowLeft'?-1:1);return}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();board.cancel();e.shiftKey?project.redo():project.undo()}if((e.key==='Delete'||e.key==='Backspace')&&[3,4].includes(page)&&board.mode!=='pen'){e.preventDefault();guard(()=>{project.removeRegion(selectedTargetId);board.setMode('rect')})}if(['r','p','v'].includes(e.key.toLowerCase())&&[3,4].includes(page))board.setMode({r:'rect',p:'pen',v:'view'}[e.key.toLowerCase()]);if(e.key==='Escape')$('contextMenu').hidden=true});

if(roleEnabledInDom())agent.setRole(activeAgentRole);
$('openExample').hidden=true;project.on(render);render();
globalThis.AgentCVDesktop={project,board,agent,imageManager,planView,pipelineView,foregroundView,toolHelp,imageStrip,inquiryView,visualSources,visualAgent,quoteVisual,go,get page(){return page},get activeCheckId(){return activeCheckId},get selectedTargetId(){return selectedTargetId},loadProject,decode,addImages,suggest,openForegroundEvidence,openCheck,editMetadata,validateAll,render};
if(import.meta.env.VITE_INSPECTION_QA==='1')setTimeout(()=>import('../qa/desktop-cycle-observer.mjs').then(({installDesktopCycleObserver})=>installDesktopCycleObserver(AgentCVDesktop)).catch(error=>console.error('QA observer failed',error)),0);
function openAlgorithm(){const r=wf().recipe,p=r?.params||{};$('matchScore').value=p.matching?.minScore??.90;$('matchError').value=p.matching?.maxError??24;$('matchMargin').value=p.matching?.minMargin??.035;$('edgeThreshold').value=p.edges?.threshold??18;$('edgeAngle').value=p.edges?.maxAngle??15;$('edgeBand').value=p.edges?.searchBand??'';$('algorithmError').textContent='';$('algorithmDialog').showModal()}

function openEvidence(){const ts=Object.keys(project.image?.result?.targets||{});if(!ts.length)throw Error('请先试跑目前图片');$('evidenceTarget').replaceChildren();for(const id of ts){const o=el('option',target(id)?.name||id);o.value=id;$('evidenceTarget').append(o)}evidencePage=0;renderEvidence();$('evidenceDialog').showModal()}
function evidenceEdge(){return project.image?.result?.targets?.[$('evidenceTarget').value]?.measurement?.edges?.[$('evidenceSide').value]}
function renderEvidence(){const edge=evidenceEdge(),box=$('evidenceBody');box.replaceChildren();if(!edge){box.append(el('p',project.image?.result?.targets?.[$('evidenceTarget').value]?.location?.reason||'这项检查未求边线或目标尚未定位'));$('evidencePage').textContent='无候选';return}box.append(btn('看原图、支持点与参数依据',()=>{const id=$('evidenceTarget').value,side=$('evidenceSide').value;$('evidenceDialog').close();planView.targetId=id;planView.explanation.open('edges',{side})},'primary'));box.append(el('p',`${edge.status} · ${edge.reason||'通过核心找线品质门槛'}`));if(edge.roi)box.append(el('p',`ROI ${Object.values(edge.roi).map(v=>Number(v).toFixed(1)).join(' / ')} · 尝试 ${edge.attempts?.length||0} 次`));const candidates=edge.candidates||[];evidencePage=Math.min(evidencePage,Math.max(0,Math.ceil(candidates.length/3)-1));for(const [i,c]of candidates.slice(evidencePage*3,evidencePage*3+3).entries()){const row=el('div',undefined,'candidate-evidence');row.append(el('p',`候选 ${evidencePage*3+i+1} · 残差 ${Number(c.geometry?.rms_px??0).toFixed(3)} px · 覆盖 ${Math.round((c.coverage||0)*100)}% · 平均宽度 ${c.profile_width||1}`),btn('采用此合格候选',()=>adoptEdgeCandidate($('evidenceTarget').value,$('evidenceSide').value,c)));box.append(row)}if(!candidates.length){const last=edge.attempts?.at(-1);box.append(el('p',last?.reason||edge.rejected_reason||'没有通过品质门槛的候选，请回到圈选或调整高级参数'))}else box.append(btn('在画布上点选候选线',()=>{edgeSelection={imageId:project.image.id,recipeId:wf().recipe.id,resultAt:project.image.result.at,targetId:$('evidenceTarget').value,side:$('evidenceSide').value,candidates};$('evidenceDialog').close();board.mode='candidate';applyCandidateOverlays();status('单击蓝色候选线即可采用；Esc 退出');board.paint()}));$('evidencePage').textContent=`${evidencePage+1} / ${Math.max(1,Math.ceil(candidates.length/3))}`;$('evidencePrev').disabled=evidencePage===0;$('evidenceNext').disabled=(evidencePage+1)*3>=candidates.length}
function applyCandidateOverlays(){if(!edgeSelection)return;if(page!==6||edgeSelection.imageId!==project.image?.id||edgeSelection.recipeId!==wf().recipe?.id||edgeSelection.resultAt!==project.image?.result?.at){edgeSelection=null;if(board.mode==='candidate')board.mode='view';return}board.overlays.push(...edgeSelection.candidates.map((c,i)=>({...c.geometry,color:'#63d2ff',label:`候选 ${i+1}`,candidate:{targetId:edgeSelection.targetId,side:edgeSelection.side,value:c}})))}
async function adoptEdgeCandidate(targetId,side,c){if(working)throw Error('请等目前运算完成');const sourceRun=project.image.result.at,loc=project.image.result.targets[targetId].location,b=loc.bounds,g=c.geometry,h=['top','bottom'].includes(side),position=h?(g.from.y+g.to.y)/2:(g.from.x+g.to.x)/2,edge=side==='top'?b.y:side==='bottom'?b.y+b.height:side==='left'?b.x:b.x+b.width,params=structuredClone(wf().recipe.params);if(params.edgeIntents?.[targetId]?.[side]){delete params.edgeIntents[targetId][side];if(!Object.keys(params.edgeIntents[targetId]).length)delete params.edgeIntents[targetId];}params.edgeAnchors=params.edgeAnchors||{};params.edgeAnchors[targetId]={...params.edgeAnchors[targetId],[side]:{offset:position-edge,angle:g.angle_deg}};project.buildRecipe(params);project.event('human_edge_candidate_adopted',{target_id:targetId,side,offset:position-edge,angle:g.angle_deg,source_run:sourceRun});edgeSelection=null;board.mode='view';$('evidenceDialog').close();await runCurrent();status('已记录人工候选意图，真实像素已重算；请重新验证全部图片')}
$('algorithmForm').onsubmit=e=>{e.preventDefault();guard(()=>{try{const old=wf().recipe?.params||{},edges={threshold:num('edgeThreshold'),maxAngle:num('edgeAngle')};if(num('edgeBand')!==null)edges.searchBand=num('edgeBand');project.buildRecipe({...old,edges,matching:{minScore:num('matchScore'),maxError:num('matchError'),minMargin:num('matchMargin')}},{actor:'human'});$('algorithmDialog').close();status('算法参数已生成新版；旧验证已失效')}catch(err){$('algorithmError').textContent=err.message}})};
$('evidenceTarget').onchange=$('evidenceSide').onchange=()=>{evidencePage=0;renderEvidence()};$('evidencePrev').onclick=()=>{evidencePage--;renderEvidence()};$('evidenceNext').onclick=()=>{evidencePage++;renderEvidence()};board.cb.chooseEdge=c=>guard(()=>adoptEdgeCandidate(c.targetId,c.side,c.value));
$('openWorkspaceFolder').onclick=()=>guard(async()=>{const result=await invoke('open_workspace_with_path');if(result){$('openProjectDialog').close();await loadProject(result.content,{path:result.path})}});$('openLegacyJson').onclick=()=>guard(async()=>{$('openProjectDialog').close();await openProject();});
$('authDialog').addEventListener('cancel',e=>{e.preventDefault();$('cancelAuth').click()});$('authDialog').addEventListener('close',()=>{$('authReply').value='';authPrompt=null;authUrl=null});window.addEventListener('keydown',e=>{if(e.key==='Escape')edgeSelection=null});
$('profileCameraTab').onclick=()=>{$('profileCameraFields').hidden=false;$('profileScaleFields').hidden=true};$('profileScaleTab').onclick=()=>{$('profileCameraFields').hidden=true;$('profileScaleFields').hidden=false};
for(const id of ['pixelPitch','magnification','workingDistance','binningX','binningY','resampleX','resampleY','cropX','cropY'])$(id).addEventListener('input',()=>{$('calibrationVerified').checked=false});
function showCloseDialog(message=''){
 let error=$('closeError');if(!error){error=el('p',undefined,'error');error.id='closeError';error.setAttribute('role','alert');$('closeDialog').querySelector('.row').before(error);}
 error.textContent=message;error.hidden=!message;
 if(!$('closeDialog').open)$('closeDialog').showModal();
}
function requestClose(){if(closing)return;if(savingProject||working){status('正在处理项目，完成前先保留窗口');return}if(project.dirty){$('saveAndClose').disabled=false;showCloseDialog();}else guard(()=>finishClose());}
if(isTauri()){getCurrentWindow().onCloseRequested(event=>{event.preventDefault();requestClose();}).catch(e=>status(e.message));listen('app-exit-requested',()=>requestClose()).catch(e=>status(e.message));}
$('saveAndClose').onclick=()=>guard(async()=>{
 if(savingProject||working||closing)return;
 const controls=['saveAndClose','discardAndClose','cancelClose'];for(const id of controls)$(id).disabled=true;
 showCloseDialog();status('正在保存并退出…');
 try{
  const saved=await saveProject();
  if(!saved){showCloseDialog('已取消保存，尚未退出；目前内容仍保留。');return;}
  if(project.dirty){showCloseDialog('保存期间又有新的修改，尚未退出；请再次保存。');return;}
  $('closeDialog').close();await finishClose();
 }catch(error){showCloseDialog('保存并退出失败：'+errorMessage(error));throw error;}
 finally{for(const id of controls)$(id).disabled=false;}
});$('discardAndClose').onclick=()=>guard(()=>finishClose({discard:true}));$('cancelClose').onclick=()=>$('closeDialog').close();
function renderAuthMethods(){const p=authProviders.find(p=>p.id===$('authProvider').value),s=$('authMethod');s.replaceChildren();for(const type of p?.types||[]){const o=el('option',type==='oauth'?'浏览器／装置登录':'API Key');o.value=type;s.append(o)}$('beginAuth').disabled=!p?.types?.length}
$('authProvider').onchange=renderAuthMethods;

async function finishClose({discard=false}={}){if(closing)return;closing=true;working=true;document.body.classList.add('app-closing');render();status('正在等待归档并保存退出位置…');try{await inspectionArchive.flush();if(discard)await sessionRecovery.discard(new Workspace().data);else await sessionRecovery.flush();await invoke('complete_app_exit');}catch(error){closing=false;working=false;document.body.classList.remove('app-closing');render();throw error;}}
const nativeDesktop=globalThis.location?.protocol==='tauri:'||!!globalThis.__TAURI_INTERNALS__;
const sessionStore=nativeDesktop?{read:()=>invoke('read_app_session'),write:content=>invoke('write_app_session',{content})}:browserSessionStore();
let restoredSession=false;if(sessionStore){sessionBooting=true;working=true;document.body.classList.add('app-restoring');render();status('正在恢复上次工作阶段…');}
const sessionRecovery=new AppSession({store:sessionStore,beforeCapture:async()=>{if(working&&!closing||savingProject||project.loading)return false;await inspectionArchive.flush();return true;},capture:()=>{if(working&&!closing||savingProject||project.loading)return null;inquiryView.flushQuestionDrafts();const recoveryPath=sessionRecovery.projectPath||historyLocation.path||null;return {project:compactSessionProject({...project.data,saved_at:new Date().toISOString()},{retainRunIds:new Set([...pinnedAlgorithmRuns(project),...(project.inspectionSelection?.runIds||[])])}),projectPath:recoveryPath,ui:workspaceView(),dirty:project.dirty,observation:{version:document.querySelector('.brand small')?.textContent||document.title,page,flowVisible:!!document.querySelector('.program-flow-rail'),evidenceVisible:!!document.querySelector('.program-evidence-panel'),graph:{runId:inquiryView.programFlow.map?.runId||null,nodes:inquiryView.programFlow.map?.geometry?.nodes?.length||0,groups:inquiryView.programFlow.map?.geometry?.groups?.length||0,dependencies:inquiryView.programFlow.map?.geometry?.edges?.length||0},nodeId:inquiryView.board()?.programBinding?.nodeId||null,canvas:{width:inquiryView.canvas?.width||0,height:inquiryView.canvas?.height||0},renderedImages:(inquiryView.board()?.items||[]).map(item=>({assetId:item.assetId,ready:inquiryView.images.get(item.assetId)?.ready===true,width:inquiryView.images.get(item.assetId)?.image?.naturalWidth||0,height:inquiryView.images.get(item.assetId)?.image?.naturalHeight||0}))}};},restore:async saved=>{restoredSession=true;if(saved.project&&typeof saved.project==='object'){await loadProject(saved.project,{resume:true,view:saved.ui});}else if(saved.projectPath){let opened=null,lastError=null;for(let attempt=0;attempt<20&&!opened;attempt++){try{opened=await invoke('open_project_document',{path:saved.projectPath});}catch(error){lastError=error;await new Promise(resolve=>setTimeout(resolve,500));}}if(!opened)throw lastError||Error('工程恢复接口未就绪');await loadProject(opened.content,{path:opened.path,resume:true,view:saved.ui});}else{project.newProject();await restoreWorkspaceView(saved.ui||{});}project.dirty=!!saved.dirty;status(saved.dirty?'已恢复上次未保存的工作阶段。':'已恢复上次项目与界面');},onError:status});
const solutionVersions=createSolutionVersionApi(invoke);
const trialHistory=new TrialHistory({api:solutionVersions,native:isTauri,location:()=>({...historyLocation,path:historyLocation.path||sessionRecovery.projectPath}),ensureLocation:async(content,location,capture)=>{const result=await solutionVersions.ensure(content,location.projectId);if(!capture||project.data===capture.projectData&&project.epoch===capture.epoch){historyLocation={path:result.path,projectId:result.projectId};sessionRecovery.schedule()}return result;},onSaved:()=>{historySaveError='';sessionRecovery.schedule();},onError:message=>{historySaveError=message;status('')}});
async function prepareHistoryCapture(options){inquiryView.flushQuestionDrafts();const captured=await trialHistory.prepare(captureTrialSnapshot(project,{...project.data,workspaceView:workspaceView()},options));if(captured.projectData!==project.data||captured.epoch!==project.epoch)throw Error('项目已切换，未执行原项目试算');return {...captured,startedAt:new Date().toISOString()};}
// Capture before execution; merge only the exact products returned by that execution.
const cloneHistory=value=>JSON.parse(JSON.stringify(value));
let batchHistory=null;
for(const [method,field,type] of [['runPipelineImage','pipelineResult','pipeline'],['runImage','result','inspection']]){const execute=project[method].bind(project);project[method]=async(...args)=>{const imageId=args[0]||project.image?.id,capture=await prepareHistoryCapture({label:type==='pipeline'?'算子方案实算':'边缘量测实算',type});let result;try{result=await execute(...args)}catch(error){if(project.pixels.has(imageId)&&!batchHistory)await trialHistory.finish(capture,{error});throw error;}const product={imageId,fields:{[field]:cloneHistory(result)}};if(batchHistory)batchHistory.products.push(product);else if(edgeHistoryTicket&&method==='runImage')Object.assign(edgeHistoryTicket,{capture,imageId,result});else await trialHistory.finish(capture,{imageResults:[product],runId:result.runId||result.run_id});return result;};}
for(const [method,field] of [['validatePipelineImages','pipelineValidation'],['validate','validation']]){const execute=project[method]?.bind(project);if(!execute)continue;project[method]=async(...args)=>{const capture=await prepareHistoryCapture({label:'图片集实算',type:'batch'}),ticket={products:[]};batchHistory=ticket;try{const result=await execute(...args);if(ticket.products.length)await trialHistory.finish(capture,{imageResults:ticket.products,workflowResult:{[field]:result}});return result;}catch(error){if(ticket.products.length)await trialHistory.finish(capture,{imageResults:ticket.products,error});throw error;}finally{if(batchHistory===ticket)batchHistory=null;}};}
const executeGeometry=inquiryView.geometry.run.bind(inquiryView.geometry);inquiryView.geometry.run=async(itemId,toolId)=>{if(inquiryView.historicalSnapshot||!inquiryView.board()?.items.some(item=>item.id===itemId&&item.geometryTools?.some(tool=>tool.id===toolId)))return;const boardId=inquiryView.boardId,capture=await prepareHistoryCapture({label:'画板几何实算',type:'geometry'}),outcome=await executeGeometry(itemId,toolId);if(outcome?.executed)await trialHistory.finish(capture,{geometry:{boardId,itemId,toolId,result:outcome.result}});else if(project.data===capture.projectData&&project.epoch===capture.epoch&&inquiryView.geometry.errors.has(toolId))await trialHistory.finish(capture,{error:inquiryView.geometry.errors.get(toolId)});return outcome;};
AgentCVDesktop.trialHistory=trialHistory;
Object.assign(AgentCVDesktop,{visualLibrary,assetLibraryView,chatArtifacts,renderAgentMessage,showSavedVisual,setAutoAdoptScheme:setAutoAdoptSchemePreference,autoAdoptScheme:()=>allowAutoAdoptScheme,setAgentRole:role=>switchAgentRole(role,{force:true}),agentRole:()=>activeAgentRole});
const solutionVersionsView=new SolutionVersionsView({api:solutionVersions,context:()=>({path:historyLocation.path||sessionRecovery.projectPath,runs:project.data.algorithmRuns||[],memoryPending:trialHistory.memoryPending.size,native:isTauri(),epoch:project.epoch,busy:working||agent.busy,content:projectContent,recoverable:!!findPortableRecovery(project)}),ensurePath:async()=>{historyLocation=await solutionVersions.ensure(projectContent(),historyLocation.projectId);sessionRecovery.schedule()},onRetry:()=>trialHistory.retry(),onExport:async()=>{if(working||agent.busy)throw Error('请先等候目前操作结束');if(!isTauri())throw Error('完整历史导出需桌面版');let path=historyLocation.path||sessionRecovery.projectPath;if(!path){historyLocation=await solutionVersions.ensure(projectContent(),historyLocation.projectId);path=historyLocation.path}const saved=await solutionVersions.export(path,projectContent());if(saved)status('完整项目、Git 历史与 LFS 原件已导出')},onImport:async()=>{if(working||agent.busy)throw Error('请先等候目前操作结束');if(project.dirty&&!confirm('目前工作区有未保存修改，仍要导入另一完整项目？'))return;const imported=await solutionVersions.import();if(!imported)return;if(imported.loadError)throw Error('项目已复制，但未载入：'+imported.loadError);if(await loadProject(imported.content,{resume:true})){historyLocation.path=imported.path;sessionRecovery.acceptProject(JSON.parse(project.serialize()),imported.path);sessionRecovery.schedule()}},onOpenRun:async runId=>{const flow=inquiryView.programFlow;flow.runId=runId;const existing=project.ensureInquiry().boards.find(b=>b.programBinding?.runId===runId);if(existing)await inquiryView.open({boardId:existing.id});else{const {buildProgramFlow}=await import('./program-flow.js');const graph=buildProgramFlow(project,{runId});await flow.openNode(graph.roots[0]);}},onError:status,onRepair:async()=>{if(working||agent.busy)throw Error('请先等候当前操作或 Agent 对话结束');const result=await rebuildPortableProgram(project,{readSources:runDirectory=>invoke('read_recorded_algorithm_sources',{runDirectory}),execute:({candidate,wrapperRun,imageIds})=>runAlgorithmProgram({title:wrapperRun.title+' · 可携重建',code:candidate.code,parameters_json:JSON.stringify(wrapperRun.parameters),image_ids:imageIds,source:algorithmContext(project,{imageIds}).source,expected_outputs:wrapperRun.expectedOutputs,justification:wrapperRun.justification},{stayOnBoard:true})});sessionRecovery.schedule();return result;},onRestore:async(content,entry)=>{if(working||agent.busy)throw Error('请先等候当前操作或 Agent 对话结束');if(project.dirty&&!confirm('目前工作区有未保存的修改；载入历史版本会取代目前画面。继续吗？'))return false;const oldPath=sessionRecovery.projectPath,oldHistory={...historyLocation};await loadProject(content,{resume:true});historyLocation=oldHistory;sessionRecovery.projectPath=oldPath;sessionRecovery.blocked=false;project.dirty=true;if(entry.runId&&project.data.algorithmRuns?.some(run=>run.runId===entry.runId)){await go(6);await inquiryView.programFlow.openNode(entry.runId+'::run')}sessionRecovery.schedule();status('已载入方案版本 '+entry.commit.slice(0,8)+'；目前项目目录尚未覆写，保存后才会更新。');return true;}});
AgentCVDesktop.solutionVersions=solutionVersions;AgentCVDesktop.solutionVersionsView=solutionVersionsView;
project.on(()=>sessionRecovery.schedule());window.addEventListener('agentcv-workspace-view-changed',()=>sessionRecovery.schedule());window.addEventListener('agentcv-question-edit-ended',()=>render());document.addEventListener('visibilitychange',()=>{if(document.hidden)sessionRecovery.flush().catch(error=>status('工作阶段尚未保存：'+error.message));});
AgentCVDesktop.inspectionArchive=inspectionArchive;AgentCVDesktop.sessionRecovery=sessionRecovery;AgentCVDesktop.workspaceView=workspaceView;AgentCVDesktop.startupReady=sessionRecovery.ready.then(async()=>{if(isTauri()&&!sessionRecovery.blocked){const notice=document.getElementById('sessionRestoreNotice');if(notice)notice.textContent='正在准备检测执行环境…';try{AgentCVDesktop.runtimePreparation=await prepareInspectionRuntime(project,invoke);}catch(error){AgentCVDesktop.runtimePreparation={ready:false,error:String(error?.message||error)};}}sessionBooting=false;document.getElementById('sessionRestoreNotice')?.remove();working=false;document.body.classList.remove('app-restoring');render();if(restoredSession&&!sessionRecovery.blocked){try{if(inquiryView.opened)await Promise.all((inquiryView.board()?.items||[]).map(item=>inquiryView.loadImage(inquiryView.asset(item))));inquiryView.paint();await inquiryView.programFlow.map?.ready;await sessionRecovery.flush();}catch(error){status('工作阶段尚未保存：'+error.message);}}if(!restoredSession&&!sessionRecovery.blocked)status('');if(isTauri()){guard(()=>imageManager.recoverMissingImports());if(!sessionRecovery.blocked)imageManager.presentPending();guard(()=>agent.connect());}});

purposeWorkspaceView=mountPurposeWorkspace({project,isBusy:()=>working,onOpenRun:runId=>inquiryView.programFlow.openNode(runId+'::run'),onOpenUnit:openInspectionUnit,onCancel:cancelInspectionExecution,execute:runCompletePurposeScheme,onError:status,onRefresh:render,onOntologyAsk:text=>quoteMainAgent({text,role:'ontology'})});

if(isTauri())installProjectDocumentOpen({invoke,listen,ready:sessionRecovery.ready,load:loadProject,busy:()=>working||savingProject||agent.busy,onError:status});
