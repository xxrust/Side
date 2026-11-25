import {validateReleaseWorkspace} from './release-lifecycle.js';
import {engineeringExperienceMethods,validateProjectExperience} from './engineering-experience.js';
import {validateImageManager} from './image-manager-model.js';
import {validateProjectResources} from './project-resources.js';
import {projectUnderstandingMethods,prepareUnderstandingState} from './project-understanding.js';
import {understandingObservationMethods} from './semantic-observations.js';
import {normalizeImageAcquisition,validateAcquisitionManifest} from './acquisition-manifest.js';
import {sealAlgorithmExecutionFacts,sealProjectExecutionFacts} from './execution-facts.js';
import {immutableJson,isImmutableJson} from './json-snapshot.js';
import {serializeProject,compactProjectForSave} from './project-serialization.js';
import {projectAcceptanceMethods,validateAcceptanceWorkspace} from './project-acceptance.js';
import {validateProjectScheme} from './scheme-validation.js';
import {workpieceExpectedMethods} from './workpiece-expected-label.js';
import {canvasConsultationMethods,validateCanvasConsultationApplications} from './canvas-consultations.js';
import {preserveTimingRequirement} from './inspection-timing.js';
import {renameFlowNode,setFlowNodeDisabled} from './purpose-node-presentation.js';
import {programFlowInquiryMethods} from './program-flow-inquiry.js';
import {pipelineEvidenceFingerprint} from './pipeline-evidence-contract.js';
import {pinnedAlgorithmRuns} from './workpiece-runner.js';
import {bindPurposeSchemeSources,purposeSchemeCapabilities} from './purpose-scheme-api.js';
import {createScheme,compileScheme,schemeFingerprint} from './purpose-compiler.js';
import {recoverCanvasThreadSessions} from './canvas-thread-model.js';
import {validateCanvasArtifactGroups,reconcileCanvasArtifactScopes} from './canvas-artifact-groups.js';
import {prepareProjectCanvases} from './canvas-project-model.js';
import {validateCanvasCollaboration} from './canvas-collaboration-state.js';
import {inquiryMethods,createInquiryState,prepareInquiry} from './visual-inquiry-model.js';
import {pipelineMethods} from './pipeline-workspace.js';
import {validatePipeline} from './pipeline-registry.js';
import {parameterSources} from './parameter-sources.js';
import {Project,clone} from './model.js';
import {foregroundParameters} from './foreground-params.js';
import {buildPlan,locationSignature,findLocationReviewBlockers} from './plan.js';
import {InspectionEngine,captureTemplate,ALGORITHM_VERSION,regionBounds} from './inspection.js';
import {validateEdgeIntents} from './edge-intent-policy.js';
import {prepareAlgorithmRuns} from './algorithm-workspace.js';
import {prepareAlgorithmPresentations} from './algorithm-presentation.js';
import {clearWorkpieceArtifactPixels} from './workpiece-live-state.js';
const uid=()=>crypto.randomUUID(),now=()=>new Date().toISOString(),finite=Number.isFinite;
const freeze=x=>{if(x&&typeof x==='object'){for(const v of Object.values(x))freeze(v);Object.freeze(x)}return x};
const blankWorkflow=()=>({revision:1,profiles:[],references:[],workpiece:{id:uid(),name:'',description:'',regions:{},revision:1},parts:[],relations:[],checks:[],recipe:null,validation:null,publication:null,pipelinePlan:null,pipelineValidation:null});
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const textField=(value,name,max)=>{if(typeof value!=='string'||value.length>max)throw Error(`${name} 必须是 ${max} 字以内的文字`)};
function targetText(patch){if(Object.hasOwn(patch,'name'))textField(patch.name,'名称',200);if(Object.hasOwn(patch,'description'))textField(patch.description,'说明',20000)}
/** Validate the domain fields before Project.load atomically swaps decoded images. */
function prepareWorkflow(data){
  prepareUnderstandingState(data);
  validateProjectExperience(data);
  validateProjectResources(data);
  validateReleaseWorkspace(data);
  validateImageManager(data);
  validateCanvasConsultationApplications(data);
  validateAcceptanceWorkspace(data);
  recoverCanvasThreadSessions(data);
  prepareAlgorithmRuns(data);
  prepareAlgorithmPresentations(data);
  prepareInquiry(data);
  prepareProjectCanvases(data);
  reconcileCanvasArtifactScopes(data);validateCanvasArtifactGroups(data);
  if(data.workflow===undefined){data.workflow=blankWorkflow();return}
  if(data.pendingPurposeScheme!==undefined){if(!record(data.pendingPurposeScheme)||typeof data.pendingPurposeScheme.proposalId!=='string'||!record(data.pendingPurposeScheme.scheme))throw Error('待审方案格式错误');data.pendingPurposeScheme.scheme=clone(data.pendingPurposeScheme.scheme);}
  const w=data.workflow;if(!Array.isArray(data.images))throw Error('项目图片清单格式错误');if(!record(w)||!record(w.workpiece))throw Error('工件工作区资料不完整');
  for(const key of ['profiles','references','parts','relations','checks'])if(!Array.isArray(w[key])||w[key].length>1000)throw Error('工件工作区清单格式不完整');
  for(const key of ['recipe','validation','publication'])if(w[key]!==null&&w[key]!==undefined&&!record(w[key]))throw Error('方案或验证资料格式错误');
  if(w.pipelinePlan){const valid=validatePipeline(w.pipelinePlan);if(!valid.valid)throw Error('算子方案格式错误：'+valid.errors.map(e=>e.message).join('；'));}
  const images=new Map((data.images||[]).map(i=>[i.id,i])),ids=new Set(),profileIds=new Set(),checkIds=new Set();
  for(const t of [w.workpiece,...w.parts]){if(!record(t)||typeof t.id!=='string'||!t.id||ids.has(t.id))throw Error('工件／部件识别重复或不完整');ids.add(t.id);targetText({name:t.name??'',description:t.description??''});t.name=t.name??'';t.description=t.description??'';t.revision=t.revision||1;if(!record(t.regions))throw Error('对象轮廓资料格式错误');for(const [imageId,points] of Object.entries(t.regions)){const im=images.get(imageId),b=regionBounds(points);if(!im||!b||points.length>10000||b.width<12||b.height<12||points.some(p=>p.x<0||p.y<0||p.x>=im.width||p.y>=im.height))throw Error('对象轮廓与图片不相容')}}
  for(const t of [w.workpiece,...w.parts])if(t.regionSources!==undefined){if(!record(t.regionSources))throw Error('范围来源格式错误');for(const source of Object.values(t.regionSources)){if(!record(source))throw Error('范围来源格式错误');if(source.parameters!==null&&source.parameters!==undefined)source.parameters=foregroundParameters(source.parameters)}}
  for(const p of w.profiles){if(!record(p)||typeof p.id!=='string'||profileIds.has(p.id))throw Error('成像配置识别错误');profileIds.add(p.id);if(p.calibration!==null&&p.calibration!==undefined&&!record(p.calibration))throw Error('标定资料格式错误')}
  for(const r of w.references){if(!record(r)||typeof r.id!=='string'||typeof r.name!=='string'||r.extractedText!=null&&typeof r.extractedText!=='string'||r.text!=null&&typeof r.text!=='string')throw Error('参考资料格式错误');if(r.text===null)delete r.text;if(r.extractedText===null)delete r.extractedText;if(!r.dataURL&&r.dataUrl)r.dataURL=r.dataUrl;if(r.parseStatus)r.status=r.parseStatus;if(typeof r.text==='string'&&r.extractedText===undefined)r.extractedText=r.text}
  for(const r of w.relations)if(!record(r)||!ids.has(r.from)||!ids.has(r.to)||r.from===r.to||typeof r.type!=='string'||!r.type||r.type.length>200)throw Error('对象关系格式错误或指向自身');
  for(const c of w.checks){if(!record(c)||typeof c.id!=='string'||checkIds.has(c.id)||!['width','height','angle','center_distance','presence'].includes(c.kind)||!c.disabled&&!ids.has(c.targetId)||!c.disabled&&c.kind==='center_distance'&&(!ids.has(c.referenceId)||c.referenceId===c.targetId)||c.min!==null&&c.min!==undefined&&!finite(c.min)||c.max!==null&&c.max!==undefined&&!finite(c.max))throw Error('检查项引用或数值错误');if(c.kind!=='center_distance')delete c.referenceId;if(['width','height','center_distance'].includes(c.kind)&&!['px','mm'].includes(c.unit))throw Error('尺寸检查仅支持 px 或 mm');checkIds.add(c.id);textField(c.name||'检查项','检查名称',200)}
  for(const im of data.images||[]){if(im.profileId&&!profileIds.has(im.profileId))throw Error('图片引用不存在的成像配置');if(im.acquisition!==undefined)im.acquisition=normalizeImageAcquisition(im.acquisition);if(im.labels!==undefined&&!record(im.labels))throw Error('图片人工标签格式错误');for(const label of Object.values(im.labels||{}))if(!record(label)||!['OK','NG','UNKNOWN'].includes(label.status)||label.reason!==undefined&&typeof label.reason!=='string')throw Error('人工标签格式错误')}
  if(data.acquisitionManifests!==undefined){if(!Array.isArray(data.acquisitionManifests)||data.acquisitionManifests.length>256)throw Error('成像接入清单列表格式错误');data.acquisitionManifests=data.acquisitionManifests.map(validateAcquisitionManifest);}
  // A stale historical recipe may still contain a target that was subsequently
  // removed; load preserves that history while runImage rejects stale recipes.
  if(w.recipe)validateEdgeIntents(w.recipe.params?.edgeIntents,Array.isArray(w.recipe.targets)?w.recipe.targets.map(t=>t.id):Array.from(ids));
}
function normalizeReference(reference){if(!reference?.name)throw Error('资料需要名称');const item={id:uid(),type:'attachment',status:'UNPARSED',association:'PENDING',createdAt:now(),revision:1,...clone(reference)};if(item.text===null)delete item.text;if(item.extractedText===null)delete item.extractedText;if(!item.dataURL&&item.dataUrl)item.dataURL=item.dataUrl;if(item.parseStatus)item.status=item.parseStatus;if(typeof item.text==='string'){item.extractedText=item.text;if(item.type==='text'&&item.status==='UNPARSED')item.status='PARSED'}return item}
export class Workspace extends Project{
  constructor(engine){super();this.inspection=engine||new InspectionEngine()}
  newProject(){clearWorkpieceArtifactPixels(this);this.pipelineSession=uid();this.epoch++;this.loadSequence=(this.loadSequence||0)+1;this.imageStore?.reset();this.imageLoadErrors?.clear();this.inspectionSelection=null;this.data={schema:'agentcv-workspace-0.9',images:[],activeId:null,config:{revision:1,measurements:[],tolerances:[],classes:[],calibration:null,recipe:null},events:[],chat:[],visualInquiry:createInquiryState(),workflow:blankWorkflow()};this.pixels.clear();this.pending.clear();this.undoStack=[];this.redoStack=[];this.dirty=false;this.notify()}
  onImageSelected(imageId){for(const board of this.data.visualInquiry?.boards||[])for(const source of board.projectSpaces?.sources||[])if(source.imageIds.includes(imageId))source.selectedImageId=imageId;}
  restoreInspectionUnit(saved,reference){
    if(!record(saved)||!Array.isArray(saved.runs)||!record(saved.record))throw Error('单件存档格式不完整');
    const restored=clone(saved.runs);prepareAlgorithmRuns({algorithmRuns:restored});
    for(const imageId of saved.record.imageIds||[])if(!this.imageRecord(imageId))throw Error('单件记录的原图不属于目前项目');
    const known=new Map((this.data.algorithmRuns||[]).map(run=>[run.runId,run]));
    for(const run of restored){
      for(const binding of run.sourceBinding?.images||[]){const image=this.imageRecord(binding.imageId);if(!image||image.width!==binding.width||image.height!==binding.height||(binding.contentSha256?(image.contentSha256||image.assetRef?.sha256||image.sha256)!==binding.contentSha256:image.sha256!==binding.imageSha256))throw Error('单件记录的来源原图与目前项目不一致');}
      const prior=known.get(run.runId);if(prior){if(prior.codeSha256!==run.codeSha256||pipelineEvidenceFingerprint({parameters:prior.parameters,sourceBinding:prior.sourceBinding,result:prior.result,procedureTrace:prior.procedureTrace,structuredLayers:prior.structuredLayers})!==pipelineEvidenceFingerprint({parameters:run.parameters,sourceBinding:run.sourceBinding,result:run.result,procedureTrace:run.procedureTrace,structuredLayers:run.structuredLayers}))throw Error('同一运算ID的来源程序或执行事实不一致');const old=prior.evidenceRevisions||[],incoming=run.evidenceRevisions||[],common=Math.min(old.length,incoming.length);for(let n=0;n<common;n++)if(JSON.stringify(old[n])!==JSON.stringify(incoming[n]))throw Error('单件依据修订历史分歧；保留当前版本，请核对来源');if(old.length>incoming.length)run.evidenceRevisions=clone(old);}
    }
    const keep=pinnedAlgorithmRuns(this),selected=new Set(restored.map(r=>r.runId)),obsolete=new Set((this.inspectionSelection?.recordRef?this.inspectionSelection.runIds:[]||[]).filter(id=>!keep.has(id)&&!selected.has(id)));
    for(const id of obsolete)known.delete(id);for(const run of restored)known.set(run.runId,sealAlgorithmExecutionFacts(run));
    this.data.algorithmRuns=[...known.values()];this.inspectionSelection={executionId:reference.executionId,unitId:saved.record.unitId,record:clone(saved.record),runIds:restored.map(run=>run.runId),recordRef:clone(reference)};this.notify();return restored;
  }
  setInspectionArtifactPreview(runId,artifactId,dataURL){
    const run=this.data.algorithmRuns?.find(run=>run.runId===runId),artifact=run?.artifacts.find(a=>a.id===artifactId);
    if(!artifact||artifact.type!=='image'||typeof dataURL!=='string'||!/^data:image\/(png|jpeg|webp);base64,/.test(dataURL))throw Error('此运算没有可用的图像产物');artifact.dataURL=artifact.dataUrl=dataURL;return artifact;
  }
  relocateProjectAssets(root){
    if(typeof root!=='string'||!(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(root)))throw Error('需要已保存工程的绝对目录');
    // Copy only changed branches. Execution facts may be shared with undo;
    // relocating a project must never rewrite paths inside an older snapshot.
    const visit=value=>{if(!value||typeof value!=='object')return value;let next=value;
      const replace=(key,item)=>{if(next===value)next=Array.isArray(value)?value.slice():{...value};Object.defineProperty(next,key,{value:item,writable:true,enumerable:true,configurable:true});};
      if(value.$asset&&value.sha256&&(value.storage==='workspace'||value.root)&&value.root!==root)replace('root',root);
      for(const [key,item]of Object.entries(value)){if(key==='root'&&next!==value)continue;const changed=visit(item);if(changed!==item)replace(key,changed);}
      return next!==value&&isImmutableJson(value)?immutableJson(next):next;
    };this.data=visit(this.data);this.inspectionSelection=visit(this.inspectionSelection);return {relocated:true};
  }
  assignProfiles(imageIds,profileId){
    const selected=new Set(imageIds);if(!this.workflow.profiles.some(profile=>profile.id===profileId))throw Error('成像配置不存在');
    this.change('image_profiles_assigned',()=>{for(const image of this.data.images)if(selected.has(image.id))image.profileId=profileId;});return {count:selected.size,profileId};
  }
  get purposeScheme(){return this.data.purposeScheme || null}
  purposeSchemeCapabilities(options={}){return purposeSchemeCapabilities(this,options)}
  setPurposeScheme(scheme,{bindCurrentSources=false,actor='human'}={}){
    if(!record(scheme))throw Error('方案必须为对象');
    scheme=preserveTimingRequirement(scheme,this.purposeScheme);
    if(bindCurrentSources)scheme=bindPurposeSchemeSources(this,scheme);
    if(actor==='agent'){
      const candidate=clone(scheme),compilation=this.validatePurposeScheme(candidate,{mode:'scheme'}),proposal={schema:'agentcv-purpose-scheme-proposal-1',proposalId:uid(),baseSchemeFingerprint:schemeFingerprint(this.purposeScheme||{}),scheme:candidate,compilation:clone(compilation),proposedAt:now(),actor:'agent',status:'PENDING_REVIEW'};
      this.mutate('purpose_scheme_proposed',()=>{this.data.pendingPurposeScheme=proposal},{proposalId:proposal.proposalId,baseSchemeFingerprint:proposal.baseSchemeFingerprint});
      return {ok:compilation.ok,status:'PENDING_REVIEW',proposalId:proposal.proposalId,schemeFingerprint:compilation.schemeFingerprint,compilation,next:'人类在方案面板采用或拒绝此候选；目前正式方案未改变'};
    }
    this.mutate('purpose_scheme_updated',()=>{this.data.purposeScheme=clone(scheme);if(this.data.purposeAcceptance)this.data.purposeAcceptance.status='STALE';this.stale('Purpose 方案改变');});
    return this.compilePurposeScheme();
  }
  adoptPurposeSchemeProposal(proposalId){
    const proposal=this.data.pendingPurposeScheme;if(!proposal||proposal.proposalId!==proposalId)throw Error('待审方案不存在或已更新');
    const currentSchemeFingerprint=schemeFingerprint(this.purposeScheme||{});
    if(typeof proposal.baseSchemeFingerprint!=='string'||proposal.baseSchemeFingerprint!==currentSchemeFingerprint){
      throw Object.assign(Error('正式方案已在候选建立后变更；请重新读取方案并重新提交候选。'),{code:'SCHEME_PROPOSAL_STALE',details:{proposalId,baseSchemeFingerprint:proposal.baseSchemeFingerprint||null,currentSchemeFingerprint}});
    }
    const candidate=preserveTimingRequirement(proposal.scheme,this.purposeScheme),compilation=this.validatePurposeScheme(candidate,{mode:'scheme'});if(!compilation.ok)throw Object.assign(Error('待审方案目前无法编译，不能采用'),{code:'SCHEME_PROPOSAL_INVALID',errors:compilation.errors});
    this.mutate('purpose_scheme_adopted',()=>{this.data.purposeScheme=clone(candidate);delete this.data.pendingPurposeScheme;if(this.data.purposeAcceptance)this.data.purposeAcceptance.status='STALE';this.stale('采用 Agent 待审方案');},{proposalId,schemeFingerprint:compilation.schemeFingerprint});
    return {ok:true,status:'ADOPTED',proposalId,schemeFingerprint:compilation.schemeFingerprint,compilation};
  }
  rejectPurposeSchemeProposal(proposalId,reason='人类拒绝此候选方案'){
    const proposal=this.data.pendingPurposeScheme;if(!proposal||proposal.proposalId!==proposalId)throw Error('待审方案不存在或已更新');
    this.mutate('purpose_scheme_rejected',()=>{this.data.lastRejectedPurposeScheme={proposalId,schemeFingerprint:schemeFingerprint(proposal.scheme),reason,at:now()};delete this.data.pendingPurposeScheme;},{proposalId,reason});
    return {ok:true,status:'REJECTED',proposalId,reason};
  }
  validatePurposeScheme(scheme=this.purposeScheme,{mode='scheme',bindCurrentSources=false}={}){scheme=preserveTimingRequirement(scheme,this.purposeScheme);return validateProjectScheme(this,bindCurrentSources?bindPurposeSchemeSources(this,scheme):scheme,{mode});}
  renameFlowNode(nodeId,title,options={}){return renameFlowNode(this,nodeId,title,options)}
  setFlowNodeDisabled(nodeId,disabled,options={}){return setFlowNodeDisabled(this,nodeId,disabled,options)}
  compilePurposeScheme(mode='scheme'){const result=this.validatePurposeScheme(this.purposeScheme || createScheme('unspecified'),{mode});this.syncCanvasConsultations?.();return result}
  get workflow(){return this.data.workflow}
  get targets(){return [this.workflow.workpiece,...this.workflow.parts]}
  getTarget(id){return this.target(id)}
  getRegion(id,imageId=this.image?.id){return this.target(id)?.regions?.[imageId]||null}
  target(id){return id===this.workflow.workpiece.id?this.workflow.workpiece:this.workflow.parts.find(p=>p.id===id)}
  notify(){if(!this.loading)super.notify()}
  prepareLoadedData(data){prepareWorkflow(data)}
  async load(input,decode){clearWorkpieceArtifactPixels(this);this.loading=true;try{validateCanvasCollaboration(input);const data=input.schema==='agentcv-workspace-0.9'?{...input,schema:'agentcv-desktop-0.8'}:input;await super.load(data,decode);this.pipelineSession=uid();this.data.schema='agentcv-workspace-0.9';const defaults=blankWorkflow();this.data.workflow={...defaults,...this.data.workflow};for(const k of ['profiles','references','parts','relations','checks'])if(!Array.isArray(this.workflow[k]))this.workflow[k]=[];
    for(const im of this.data.images)if(im.pipelineResult){im.previousPipelineResult=im.pipelineResult;delete im.pipelineResult}if(this.workflow.pipelineValidation)this.workflow.pipelineValidation.status='STALE';
    this.workflow.workpiece={...defaults.workpiece,...this.workflow.workpiece,regions:this.workflow.workpiece?.regions||{}};
    for(const p of this.workflow.parts){p.regions=p.regions||{};p.revision=p.revision||1}for(const img of this.data.images){img.labels=img.labels||{};if(img.result){img.previous_result=img.result;delete img.result}}
    if(this.workflow.recipe)this.workflow.recipe.status='STALE';if(this.workflow.validation)this.workflow.validation.status='STALE';if(this.workflow.publication)this.workflow.publication.status='STALE';sealProjectExecutionFacts(this.data);this.dirty=false;}finally{this.loading=false}this.notify();
  }
  async addImages(files,decode){await super.addImages(files,decode);for(const img of this.data.images){img.labels=img.labels||{};if(!img.profileId&&this.workflow.profiles.length===1)img.profileId=this.workflow.profiles[0].id}this.stale('图片集改变',true);this.notify()}
  stale(reason,recipe=true){if(this.data.purposeAcceptance)this.data.purposeAcceptance.status='STALE';if(this.workflow.pipelineValidation)this.workflow.pipelineValidation.status='STALE';for(const im of this.data.images)if(im.pipelineResult){im.previousPipelineResult=im.pipelineResult;delete im.pipelineResult}if(recipe&&this.workflow.recipe)this.workflow.recipe.status='STALE';if(this.workflow.validation)this.workflow.validation.status='STALE';if(this.workflow.publication)this.workflow.publication.status='STALE';for(const img of this.data.images)if(img.result){img.previous_result=img.result;delete img.result}this.workflow.lastChangeReason=reason}
  change(action,fn,{recipe=true,detail={}}={}){this.mutate(action,()=>{fn();this.workflow.revision++;this.stale(action,recipe)},detail)}
  setProfile(patch,id=patch.id){const existing=this.workflow.profiles.find(p=>p.id===id),profile={id:uid(),name:'成像配置',pixelSizeUm:null,magnification:null,workingDistanceMm:null,binning:1,resample:1,binningX:1,binningY:1,resampleX:1,resampleY:1,width:this.image?.width||null,height:this.image?.height||null,calibration:null,revision:0,...existing,...clone(patch)};
    for(const [common,x,y] of [['binning','binningX','binningY'],['resample','resampleX','resampleY']])if(Object.hasOwn(patch,common)){if(!Object.hasOwn(patch,x))profile[x]=patch[common];if(!Object.hasOwn(patch,y))profile[y]=patch[common]}
    for(const key of ['pixelSizeUm','magnification','workingDistanceMm','binning','resample','binningX','binningY','resampleX','resampleY'])if(profile[key]!==null&&(!finite(profile[key])||profile[key]<=0))throw Error('像元、倍率、合并及重采样比例必须大于零');
    if(existing?.calibration&&!Object.hasOwn(patch,'calibration')&&['pixelSizeUm','magnification','workingDistanceMm','binningX','binningY','resampleX','resampleY','width','height'].some(k=>profile[k]!==existing[k]))profile.calibration={...profile.calibration,verified:false,invalidationReason:'成像配置改变，请重新标定或明确确认原标定仍适用'};
    if(profile.calibration){const c=profile.calibration;if(!(finite(c.knownMm)&&finite(c.pixels)&&c.knownMm>0&&c.pixels>0)&&!(finite(c.mmPerPixelX)&&finite(c.mmPerPixelY)&&c.mmPerPixelX>0&&c.mmPerPixelY>0&&typeof c.source==='string'&&c.source.trim()))throw Error('实测标定需要已知长度／像素距离，或有来源的双轴实测比例');profile.calibration={width:profile.width,height:profile.height,...c}}
    this.change('profile_updated',()=>{profile.revision++;if(existing)this.workflow.profiles[this.workflow.profiles.indexOf(existing)]=profile;else this.workflow.profiles.push(profile);if(this.workflow.profiles.length===1)for(const img of this.data.images)if(!img.profileId)img.profileId=profile.id});return profile;
  }
  assignProfile(imageId,profileId){const image=this.data.images.find(i=>i.id===imageId);if(!image||!this.workflow.profiles.some(p=>p.id===profileId))throw Error('图片或成像配置不存在');this.change('image_profile_assigned',()=>{image.profileId=profileId})}
  scale(imageId=this.image?.id){const image=this.data.images.find(i=>i.id===imageId),profile=this.workflow.profiles.find(p=>p.id===image?.profileId);if(!profile)return {status:'UNKNOWN',reason:'图片未关联成像配置'};
    const theoreticalX=finite(profile.pixelSizeUm)&&finite(profile.magnification)?profile.pixelSizeUm/1000/profile.magnification*(profile.binningX||profile.binning||1)/(profile.resampleX||profile.resample||1):null,theoreticalY=finite(profile.pixelSizeUm)&&finite(profile.magnification)?profile.pixelSizeUm/1000/profile.magnification*(profile.binningY||profile.binning||1)/(profile.resampleY||profile.resample||1):null,theoretical={theoreticalMmPerPixel:theoreticalX===theoreticalY?theoreticalX:null,theoreticalMmPerPixelX:theoreticalX,theoreticalMmPerPixelY:theoreticalY};
    if((profile.width&&profile.width!==image.width)||(profile.height&&profile.height!==image.height))return {status:'UNKNOWN',...theoretical,reason:'图片解析度与配置不相容，请核对裁切／重采样，不能沿用物理尺度'};
    const c=profile.calibration,ratio=c?.knownMm/c?.pixels,sx=c?.mmPerPixelX??ratio,sy=c?.mmPerPixelY??ratio;
    if(c?.verified===true&&finite(sx)&&finite(sy)&&sx>0&&sy>0&&c.width===image.width&&c.height===image.height&&(finite(ratio)&&ratio>0||typeof c.source==='string'&&c.source.trim()))return {status:'VALID',mmPerPixel:sx===sy?sx:null,mmPerPixelX:sx,mmPerPixelY:sy,...theoretical,profileId:profile.id,profileRevision:profile.revision,reason:'使用已确认的同解析度平面实测标定；适用工作距离及畸变条件需人工核对'};
    return {status:theoreticalX?'THEORETICAL':'UNKNOWN',...theoretical,reason:'像元／倍率只提供理论比例，mm 判定需要已确认且匹配图片的实测标定'};
  }

  addReference(reference){const item=normalizeReference(reference);this.change('reference_added',()=>this.workflow.references.push(item));return item}
  importCanvasReferences(boardId,spaceId,references){
    const items=references.map(normalizeReference);if(!items.length)return [];
    const inquiry=clone(this.data.visualInquiry),board=inquiry.boards.find(b=>b.id===boardId),space=board?.projectSpaces?.references.find(s=>s.id===spaceId);
    if(!space)throw Error('参考资料空间已不存在，请重新选择导入位置');
    space.referenceIds.push(...items.map(item=>item.id));board.revision++;
    prepareProjectCanvases({...this.data,workflow:{...this.workflow,references:[...this.workflow.references,...items]},visualInquiry:inquiry});
    this.change('canvas_references_imported',()=>{this.workflow.references.push(...items);this.data.visualInquiry=inquiry});
    return items;
  }

  updateReference(id,patch){const item=this.workflow.references.find(r=>r.id===id);if(!item)throw Error('资料不存在');this.change('reference_updated',()=>{Object.assign(item,clone(patch),patch.dataUrl?{dataURL:patch.dataUrl}:{},patch.parseStatus?{status:patch.parseStatus}:{},typeof patch.text==='string'?{extractedText:patch.text}:{},{id,revision:item.revision+1});if(item.text===null)delete item.text;if(item.extractedText===null)delete item.extractedText})}
  setWorkpiece(patch){targetText(patch);const w=this.workflow.workpiece;this.change('workpiece_updated',()=>Object.assign(w,clone(patch),{id:w.id,regions:w.regions,revision:w.revision+1}));return w}
  addPart(patch={}){targetText(patch);const part={id:uid(),name:patch.name||`部件 ${this.workflow.parts.length+1}`,description:patch.description||'',regions:{},revision:1};this.change('part_added',()=>this.workflow.parts.push(part));return part}
  setPart(id,patch){targetText(patch);const p=this.workflow.parts.find(x=>x.id===id);if(!p)throw Error('部件不存在');this.change('part_updated',()=>Object.assign(p,clone(patch),{id,regions:p.regions,revision:p.revision+1}));return p}
  removePart(id){if(!this.workflow.parts.some(p=>p.id===id))return;this.change('part_removed',()=>{this.workflow.parts=this.workflow.parts.filter(p=>p.id!==id);this.workflow.relations=this.workflow.relations.filter(r=>r.from!==id&&r.to!==id);for(const c of this.workflow.checks.filter(c=>c.targetId===id||c.referenceId===id))c.disabled=true})}
  setRegion(targetId,points,imageId=this.image?.id,provenance={kind:'manual'}){const target=this.target(targetId),image=this.data.images.find(i=>i.id===imageId),bounds=regionBounds(points);if(!target||!image||!bounds||bounds.width<12||bounds.height<12||points.some(p=>p.x<0||p.y<0||p.x>=image.width||p.y>=image.height))throw Error('轮廓必须在图片内，至少 12 × 12 px，且包含三个有效点');if(!record(provenance)||!['manual','local_foreground','agent'].includes(provenance.kind))throw Error('范围来源格式错误');if(provenance.parameters!==null&&provenance.parameters!==undefined)provenance={...provenance,parameters:foregroundParameters(provenance.parameters)};const previous=target.regionSources?.[imageId],source={...clone(provenance),inputSha256:image.sha256,at:now(),confirmedBy:'human'};if(source.kind==='manual'&&previous)source.initialSource=previous.initialSource||{kind:previous.kind,method:previous.method,at:previous.at};this.change('target_region_updated',()=>{target.regions[imageId]=clone(points);target.regionSources=target.regionSources||{};target.regionSources[imageId]=source;target.revision++;image.revision++},{detail:{target_id:targetId,image_id:imageId,source:source.kind}});return target}
  removeRegion(targetId,imageId=this.image?.id){const t=this.target(targetId);if(!t)throw Error('对象不存在');this.change('target_region_removed',()=>{delete t.regions[imageId];if(t.regionSources)delete t.regionSources[imageId];t.revision++})}
  setRelations(relations){if(!Array.isArray(relations)||relations.some(r=>!this.target(r.from)||!this.target(r.to)||r.from===r.to||typeof r.type!=='string'||!r.type||r.type.length>200))throw Error('关系需要有效的两个对象和关系说明');this.change('relations_updated',()=>{this.workflow.relations=clone(relations)})}
  checkPatch(input,existing={}){const c={id:uid(),name:'检查项',kind:'presence',unit:'px',expected:true,revision:0,...existing,...clone(input)};if(c.kind!=='center_distance')delete c.referenceId;if(!['width','height','center_distance','angle','presence'].includes(c.kind))throw Error('不支持的检查类型');if(!this.target(c.targetId))throw Error('请选择检查对象');if(c.kind==='center_distance'&&(!this.target(c.referenceId)||c.referenceId===c.targetId))throw Error('中心距离需要另一个参照对象');c.unit=c.kind==='angle'?'deg':c.kind==='presence'?'boolean':c.unit;if(['width','height','center_distance'].includes(c.kind)&&!['px','mm'].includes(c.unit))throw Error('尺寸检查仅支持 px 或 mm');if(!['px','mm','deg','boolean'].includes(c.unit))throw Error('不支持的单位');if(c.min!==undefined&&c.min!==null&&!finite(c.min)||c.max!==undefined&&c.max!==null&&!finite(c.max)||finite(c.min)&&finite(c.max)&&c.min>c.max)throw Error('合格上下限无效');return c}
  addCheck(input){const c=this.checkPatch(input);this.change('check_added',()=>{c.revision++;this.workflow.checks.push(c)});return c}
  updateCheck(id,patch){const existing=this.workflow.checks.find(c=>c.id===id);if(!existing)throw Error('检查项不存在');const c=this.checkPatch(patch,existing);this.change('check_updated',()=>{c.id=id;c.revision++;this.workflow.checks[this.workflow.checks.indexOf(existing)]=c;for(const img of this.data.images)if(img.labels?.[id])img.labels[id].needsReview=true});return c}
  removeCheck(id){this.change('check_removed',()=>{this.workflow.checks=this.workflow.checks.filter(c=>c.id!==id)})}
  setLabel(imageId,checkId,label){const img=this.data.images.find(i=>i.id===imageId),check=this.workflow.checks.find(c=>c.id===checkId);if(!img||!check)throw Error('图片或检查项不存在');if(label.source!==undefined&&label.source!=='human')throw Error('Agent 建议不能作人工验收答案，请由用户确认');if(!['OK','NG','UNKNOWN'].includes(label.status))throw Error('人工答案须为 OK、NG 或 UNKNOWN');this.change('human_label_set',()=>{img.labels=img.labels||{};img.labels[checkId]={...clone(label),status:label.status,reason:label.reason||'',source:'human',at:now(),checkRevision:check.revision,needsReview:false}},{recipe:false})}
  clearLabel(imageId,checkId){const img=this.data.images.find(i=>i.id===imageId);if(!img)throw Error('图片不存在');this.change('human_label_removed',()=>{delete img.labels?.[checkId]},{recipe:false})}
  async withInspectionImage(imageId,callback){
    if(!this.imageRecord(imageId))throw Error('图片不存在');const cached=this.pixels.get(imageId);
    if(cached&&!this.imageLoadErrors.has(imageId)){const release=this.pinImages([imageId]);try{return await callback(cached)}finally{release()}}
    return this.withImagePixels([imageId],rasters=>callback(rasters[0]));
  }
  async suggestForeground(imageId=this.image?.id,parameters){
    const image=this.imageRecord(imageId),epoch=this.epoch;if(!image)throw Error('请先导入图片');const saved=this.workflow.workpiece.regionSources?.[imageId]?.parameters,selected=clone(parameters??saved??{});
    return this.withInspectionImage(imageId,async raster=>{const result=await this.inspection.foreground(raster,selected);if(epoch!==this.epoch||this.imageRecord(imageId)!==image||this.imageLoadErrors.has(imageId))throw Error('前景计算期间图片已变更，结果已丢弃');return result;});
  }
  signature(){const w=this.workflow;return JSON.stringify({algorithm:ALGORITHM_VERSION,profiles:w.profiles,references:w.references.map(r=>({id:r.id,revision:r.revision,status:r.status,association:r.association,targetId:r.targetId})),workpiece:w.workpiece,parts:w.parts,relations:w.relations,checks:w.checks,images:this.data.images.map(i=>({id:i.id,sha256:i.contentSha256||i.assetRef?.sha256||i.sha256,width:i.width,height:i.height,profileId:i.profileId}))})}
  labelSignature(){return JSON.stringify(this.data.images.map(i=>({id:i.id,labels:i.labels||{}})))}
  buildRecipe(params={},provenance={}){const matching=params.matching||{},edges=params.edges||{};for(const [key,lo,hi] of [['minScore',.85,1],['maxError',1,50],['minMargin',.01,.5]])if(matching[key]!==undefined&&(!finite(matching[key])||matching[key]<lo||matching[key]>hi))throw Error('模板匹配品质参数超出支持范围');for(const [key,lo,hi] of [['threshold',1,255],['maxAngle',0,20],['searchBand',10,100]])if(edges[key]!==undefined&&(!finite(edges[key])||edges[key]<lo||edges[key]>hi))throw Error('找线参数超出支持范围');const checks=this.workflow.checks.filter(c=>!c.disabled);if(!checks.length)throw Error('请先建立至少一个检查项');for(const c of checks)if(c.kind!=='presence'&&(!finite(c.min)||!finite(c.max)))throw Error(`${c.name} 尚未定义合格范围`);
    const ids=[...new Set(checks.flatMap(c=>[c.targetId,c.referenceId]).filter(Boolean))],targets=ids.map(id=>{const t=this.target(id);if(!t)throw Error('检查引用的对象已不存在');const imageId=(params.referenceImageId&&t.regions[params.referenceImageId]?params.referenceImageId:Object.keys(t.regions)[0]),image=this.data.images.find(i=>i.id===imageId);if(!image||!this.pixels.has(imageId))throw Error(`${t.name||'目标'} 尚未在图片上圈定`);return {id,name:t.name,referenceImageId:imageId,referenceSha256:image.sha256,template:captureTemplate(this.pixels.get(imageId),t.regions[imageId])}});
    if(params.edgeAnchors!==undefined){if(!record(params.edgeAnchors)||Object.keys(params.edgeAnchors).length>targets.length)throw Error('候选边教学格式错误');for(const [id,anchors] of Object.entries(params.edgeAnchors)){const target=targets.find(t=>t.id===id);if(!target||!record(anchors)||Object.keys(anchors).length>4)throw Error('候选边必须引用目前方案的有效目标');for(const [side,a] of Object.entries(anchors)){if(!['top','bottom','left','right'].includes(side)||!record(a)||!finite(a.offset)||!finite(a.angle)||Object.keys(a).length>8||JSON.stringify(a).length>4096)throw Error('候选边偏移／角度资料错误');const horizontal=side==='top'||side==='bottom',normal=horizontal?target.template.bounds.height:target.template.bounds.width,band=edges.searchBand??Math.max(12,Math.min(45,normal*.07));if(Math.abs(a.offset)>band*.85+.01||a.angle< -180||a.angle>180)throw Error('候选边超出已验证搜寻范围');let deviation=Math.abs(a.angle)%180;deviation=Math.min(deviation,180-deviation);if((horizontal?deviation:90-deviation)>(edges.maxAngle??15)+.25)throw Error('候选角度超出目前算法支持方向')}}}
    validateEdgeIntents(params.edgeIntents,ids);
    const sources=parameterSources(params,this.workflow.recipe,provenance);this.checkpoint();const recipe={parameterSources:sources,id:uid(),revision:(this.workflow.recipe?.revision||0)+1,status:'READY',createdAt:now(),algorithm_version:ALGORITHM_VERSION,dependencySignature:this.signature(),checks:clone(checks),targets,params:{...clone(params),matching:{minScore:.90,maxError:24,minMargin:.035,...clone(matching)},edges:{threshold:18,maxAngle:15,...clone(edges)}}};this.workflow.recipe=recipe;for(const image of this.data.images)if(image.result){image.previous_result=image.result;delete image.result}if(this.workflow.validation)this.workflow.validation.status='STALE';if(this.workflow.publication)this.workflow.publication.status='STALE';this.event('recipe_generated',{recipe_revision:recipe.revision});return recipe}
  async runImage(imageId=this.image?.id){
    const image=this.imageRecord(imageId),recipe=this.workflow.recipe;if(!image)throw Error('图片不存在');if(!recipe||recipe.status!=='READY'||recipe.dependencySignature!==this.signature())throw Error('检测方案尚未生成或已失效，请重新生成');
    const epoch=this.epoch,sig=this.signature(),revision=recipe.revision;
    return this.withInspectionImage(imageId,async raster=>{if(epoch!==this.epoch||sig!==this.signature()||this.imageRecord(imageId)!==image||this.workflow.recipe?.id!==recipe.id)throw Error('运算期间依赖已变更，结果已丢弃');const result=await this.inspection.execute(raster,clone(recipe),this.scale(imageId));if(epoch!==this.epoch||sig!==this.signature()||this.workflow.recipe?.revision!==revision||this.workflow.recipe?.id!==recipe.id||this.imageLoadErrors.has(imageId))throw Error('运算期间依赖已变更，结果已丢弃');image.result={...result,run_id:uid(),at:now(),input_sha256:image.sha256,inputContentSha256:image.contentSha256||image.assetRef?.sha256||null,recipe_id:recipe.id,recipe_revision:revision,dependencySignature:sig};this.dirty=true;this.notify();return image.result;});
  }
  reviewLocation(targetId,status,note='',{source='human'}={}){if(source!=='human')throw Error('Agent 建议不能作人工定位复核');if(!['CORRECT','WRONG'].includes(status))throw Error('定位复核须为 CORRECT 或 WRONG');textField(note,'定位复核说明',2000);const recipe=this.workflow.recipe,check=recipe?.checks.find(c=>c.targetId===targetId||c.referenceId===targetId);if(!check)throw Error('目标不在目前方案中');const plan=buildPlan(this,{checkId:check.id,targetId}),matching=plan.matching.find(t=>t.targetId===targetId),image=this.image,result=image?.result;if(plan.status!=='READY'||plan.current.status!=='CURRENT'||matching?.status!=='LOCATED'||!result?.run_id)throw Error('只能复核目前方案已可靠定位的当前结果，请先重新运算');const review={status,note,source:'human',at:now(),recipeId:recipe.id,recipeRevision:recipe.revision,dependencySignature:recipe.dependencySignature,inputSha256:image.sha256,resultRunId:result.run_id,locationSignature:locationSignature(result.targets[targetId].location)};this.checkpoint();if(!record(image.locationReviews))image.locationReviews={};image.locationReviews[targetId]=review;this.event('location_reviewed',{target_id:targetId,status,note,source:'human',recipe_id:recipe.id,recipe_revision:recipe.revision,result_run_id:result.run_id});return review}
  async validate(progress=()=>{},cancel=()=>false){if(this.data.activeAlgorithmPresentationId||this.data.images.some(image=>image.algorithmMeasurement))throw Error('目前有程序方案，不能以旧配方的验证代替；请先返回内置方案或完成程序图片集验证');const recipe=this.workflow.recipe;if(!recipe||recipe.status!=='READY')throw Error('请先生成检测方案');const epoch=this.epoch,sig=this.signature(),labels=this.labelSignature(),rows=[];let aborted=false;
    for(let i=0;i<this.data.images.length;i++){if(cancel()||epoch!==this.epoch){aborted=true;break}const image=this.data.images[i];progress(i,this.data.images.length);const result=await this.runImage(image.id);for(const c of recipe.checks){const label=image.labels?.[c.id],expected=label&&label.source==='human'&&!label.needsReview&&label.checkRevision===c.revision&&['OK','NG'].includes(label.status)?label.status:null,actual=result.checks[c.id]?.status||'UNKNOWN';rows.push({imageId:image.id,imageName:image.name,checkId:c.id,checkName:c.name,expected,actual,reason:result.checks[c.id]?.reason||'',labelReason:label?.reason||'',correct:expected?actual===expected:null,independent:!!image.sha256&&recipe.targets.every(t=>!!t.referenceSha256&&t.referenceImageId!==image.id&&t.referenceSha256!==image.sha256)})}}
    if(epoch!==this.epoch||sig!==this.signature()||labels!==this.labelSignature())throw Error('验证期间图片、标注或方案改变，验证结果已丢弃');const labeled=rows.filter(r=>r.expected),correct=labeled.filter(r=>r.correct).length,independent=labeled.filter(r=>r.independent).length;
    const byCheck=recipe.checks.map(c=>{const relevant=labeled.filter(r=>r.checkId===c.id),correct=relevant.filter(r=>r.correct).length;return {checkId:c.id,name:c.name,labeled:relevant.length,independentLabeled:relevant.filter(r=>r.independent).length,correct,accuracy:relevant.length?correct/relevant.length:null,falseAccept:relevant.filter(r=>r.expected==='NG'&&r.actual==='OK').length,falseReject:relevant.filter(r=>r.expected==='OK'&&r.actual==='NG').length,unknown:relevant.filter(r=>r.actual==='UNKNOWN').length}});
    const validation={id:uid(),at:now(),status:aborted?'CANCELLED':!labeled.length?'NO_LABELS':correct===labeled.length?'PASSED':'FAILED',recipeId:recipe.id,recipeRevision:recipe.revision,dependencySignature:sig,labelSignature:labels,total:rows.length,labeled:labeled.length,correct,incorrect:labeled.filter(r=>r.actual!=='UNKNOWN'&&!r.correct).length,unknown:labeled.filter(r=>r.actual==='UNKNOWN').length,accuracy:labeled.length?correct/labeled.length:null,independentLabeled:independent,byCheck,falseAccept:labeled.filter(r=>r.expected==='NG'&&r.actual==='OK').length,falseReject:labeled.filter(r=>r.expected==='OK'&&r.actual==='NG').length,rows};this.workflow.validation=validation;this.event('validation_completed',{status:validation.status,labeled:validation.labeled});progress(this.data.images.length,this.data.images.length);return validation}
  locationReviewBlockers(){return findLocationReviewBlockers(this)}
  publish(){if(this.data.activeAlgorithmPresentationId||this.data.images.some(image=>image.algorithmMeasurement))throw Error('程序方案仍为 TRIAL，不能使用旧配方验证发布；需完成同一程序方案的独立图片集验证');const blockers=this.locationReviewBlockers();if(blockers.length)throw Error(`仍有 ${blockers.length} 项定位被人工确认错误，请修正方案并重新验证`);const {recipe,validation}=this.workflow;if(!recipe||recipe.status!=='READY'||!validation||validation.status!=='PASSED'||validation.recipeId!==recipe.id||validation.dependencySignature!==this.signature()||validation.labelSignature!==this.labelSignature())throw Error('只有目前方案通过人工标签比对后才可发布');if(!validation.labeled)throw Error('没有人工标注，不能正式发布');if(!validation.independentLabeled)throw Error('正式发布需要至少一张未用作模板且已标注的独立验证图');const missing=recipe.checks.filter(c=>!validation.rows.some(r=>r.checkId===c.id&&r.expected&&r.independent));if(missing.length)throw Error(`以下检查缺少独立人工标注：${missing.map(c=>c.name).join('、')}`);
    const publication={id:uid(),at:now(),status:'PUBLISHED',recipeRevision:recipe.revision,snapshot:{recipe:clone(recipe),validation:clone(validation),workpiece:clone(this.workflow.workpiece),parts:clone(this.workflow.parts),relations:clone(this.workflow.relations),profiles:clone(this.workflow.profiles),references:clone(this.workflow.references),images:this.data.images.map(i=>({id:i.id,name:i.name,sha256:i.sha256,profileId:i.profileId,labels:clone(i.labels||{}),locationReviews:clone(i.locationReviews||{})}))}};freeze(publication.snapshot);this.workflow.publication=publication;this.event('recipe_published',{publication_id:publication.id});return publication}
  context(_side,page,selection={}){if(this.purposeScheme?.execution?.unit==='workpiece'||this.data.images.length>200){const image=this.image;return {page,workflow:'画板单件检测',image:image?{id:image.id,name:image.name,width:image.width,height:image.height,contentSha256:image.contentSha256,profileId:image.profileId}:null,dataset:{imageCount:this.data.images.length,read:'get_dataset_images',offset:0,images:this.listImageRecords({limit:50}).items},scale:image?this.scale():null,workpiece:clone(this.workflow.workpiece),parts:clone(this.workflow.parts),relations:clone(this.workflow.relations),references:this.workflow.references.slice(0,32).map(r=>({id:r.id,name:r.name,status:r.status,association:r.association,availableTextChars:(r.extractedText||r.text||'').length,read:'read_reference'})),scheme:this.purposeScheme?{id:this.purposeScheme.id,unit:'workpiece',nodeCount:this.purposeScheme.operatorGraph?.nodes?.length||0,classificationSpec:clone(this.purposeScheme.classificationSpec),read:'get_purpose_scheme'}:null,scope:'当前单件与分页资料集metadata，像素按需读取；最终分类按明确规格。'};}const plan=buildPlan(this,selection);let remaining=12000;const references=this.workflow.references.map(r=>{const text=r.extractedText||'',limit=Math.min(1500,remaining),excerpt=text.slice(0,limit);remaining-=excerpt.length;return {id:r.id,name:r.name,type:r.type,status:r.status,association:r.association,targetId:r.targetId,parseNote:r.parseNote,truncated:!!r.truncated||text.length>excerpt.length,availableTextChars:text.length,extractedText:excerpt}});const raw=this.image?.result,targets=raw?Object.fromEntries(Object.entries(raw.targets||{}).map(([id,t])=>{const m=t.measurement;return [id,{location:t.location?{status:t.location.status,reason:t.location.reason,bounds:t.location.bounds,quality:t.location.quality,method:t.location.method}:null,measurement:m?{status:m.status,reason:m.reason,width:m.width,height:m.height,angle:m.angle,center:m.center,corners:m.corners,edges:m.edges?Object.fromEntries(Object.entries(m.edges).map(([side,e])=>[side,{status:e.status,reason:e.reason,roi:e.roi,parameter_assessment:e.parameter_assessment,selected:e.selected?{id:e.selected.id,geometry:e.selected.geometry,quality:e.selected.quality,coverage:e.selected.coverage}:null,candidates:e.candidates?.slice(0,12).map(c=>({id:c.id,geometry:c.geometry,quality:c.quality,distance_to_intent:c.distance_to_intent})),attempts:e.attempts?.map(a=>({profileWidth:a.profileWidth,tangentTrim:a.tangentTrim,status:a.status,reason:a.reason,candidate_count:a.candidate_count,eligible_count:a.eligible_count,selected:a.selected,ambiguous:a.ambiguous}))}])):null}:null}]})):null;return {...this.pipelineContext(),page,pipelineView:selection.pipelineView||null,plan:{status:plan.status,revision:plan.binding?.revision,source:'依人确认的示教，编译内置算法流程；尚未由模型自主搜索算法',selectedStepId:selection.stepId||null,selection:plan.selection,current:plan.current,steps:plan.steps,matching:plan.matching.map(({review,...target})=>({...target,review:review?{status:review.status,note:review.note,source:review.source,at:review.at}:null})),edges:plan.edges.map(t=>({...t,sides:t.sides.map(({attempts,...s})=>s)})),limits:plan.limits,evidence:{currentResults:plan.evidence.currentResults,staleResults:plan.evidence.staleResults,unrun:plan.evidence.unrun,groups:plan.evidence.groups,scoreRanges:plan.evidence.scoreRanges,locationReviews:(({rows,unresolvedWrongRows,...aggregate})=>aggregate)(plan.evidence.locationReviews),unresolvedWrongCount:plan.evidence.unresolvedWrongCount,unresolvedWrongs:plan.evidence.unresolvedWrongs.slice(0,12),notes:plan.evidence.notes}},workflow:'通用工件检测',image:this.image?{id:this.image.id,name:this.image.name,width:this.image.width,height:this.image.height,profileId:this.image.profileId}:null,scale:this.scale(),workpiece:clone(this.workflow.workpiece),parts:clone(this.workflow.parts),relations:clone(this.workflow.relations),checks:clone(this.workflow.checks),references,recipe:this.workflow.recipe?{status:this.workflow.recipe.status,revision:this.workflow.recipe.revision,algorithm_version:ALGORITHM_VERSION}:null,labels:clone(this.image?.labels||{}),result:raw?{status:raw.status,checks:raw.checks,recipe_revision:raw.recipe_revision,algorithm_version:raw.algorithm_version,targets}:null}}

  attachImageAcquisition(imageId,acquisition){
    const img=this.imageRecord(imageId)||(this.data.images||[]).find(i=>i.id===imageId);
    if(!img)throw Error('图片不存在：'+imageId);
    const normalized=normalizeImageAcquisition({...acquisition,imageId:img.id,fileName:acquisition?.fileName||img.name,...((img.contentSha256||img.assetRef?.sha256||img.sha256)?{sha256:acquisition?.sha256||img.contentSha256||img.assetRef?.sha256||img.sha256}:{})});
    const actualHash=img.contentSha256||img.assetRef?.sha256||img.sha256;
    if(actualHash&&normalized.sha256&&actualHash.toLowerCase()!==normalized.sha256.toLowerCase())throw Error('成像清单 sha256 与当前图片内容身份不一致');
    this.mutate('image_acquisition_attached',()=>{img.acquisition=normalized;});
    return clone(normalized);
  }
  importAcquisitionManifest(manifest){
    const validated=validateAcquisitionManifest(manifest);
    const matched=[],unmatched=[];
    this.mutate('acquisition_manifest_imported',()=>{
      this.data.acquisitionManifests??=[];
      this.data.acquisitionManifests=[...this.data.acquisitionManifests.filter(m=>m.manifestId!==validated.manifestId),validated];
      for(const item of validated.items){
        const img=(this.data.images||[]).find(i=>(item.imageId&&i.id===item.imageId)||((i.contentSha256||i.assetRef?.sha256||i.sha256||'').toLowerCase()===item.sha256)||(item.fileName&&i.name===item.fileName));
        if(!img){unmatched.push(item.fileName||item.imageId||item.sha256);continue;}
        const actualHash=(img.contentSha256||img.assetRef?.sha256||img.sha256||'').toLowerCase();
        if(actualHash&&actualHash!==item.sha256)throw Error(`图片 ${img.name} 的 sha256 与清单不一致，未套用`);
        img.acquisition=normalizeImageAcquisition({...item,manifestId:validated.manifestId,imageId:img.id,fileName:item.fileName||img.name});
        matched.push({imageId:img.id,fileName:img.name,evidenceDomain:img.acquisition.evidenceDomain});
      }
    });
    return {manifestId:validated.manifestId,evidenceDomain:validated.evidenceDomain,matched,unmatched};
  }
  serialize(){const compact=compactProjectForSave(this.data,{currentSchemeFingerprint:this.purposeScheme?schemeFingerprint(this.purposeScheme):null});return serializeProject({...compact,schema:'agentcv-workspace-0.9',saved_at:now()},2)}
}

Object.assign(Workspace.prototype,pipelineMethods,inquiryMethods,programFlowInquiryMethods,canvasConsultationMethods,workpieceExpectedMethods,projectAcceptanceMethods,projectUnderstandingMethods,understandingObservationMethods,engineeringExperienceMethods);
