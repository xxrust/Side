import {copy,object,text,strings,boundedJson} from './understanding-utils.js';
import {
  LIGHT_TYPES,
  DELIVERY_FORMS,
  CAPTURE_MODES,
  LABEL_STATUSES,
  DATASET_SPLITS,
  CALIBRATION_STATUSES,
  MOTION_MODES,
  normalizeHardwareCatalog,
  findCameraAsset,
  findLightAsset,
} from './hardware-catalog.js';

export const ACQUISITION_MANIFEST_SCHEMA='agentcv-acquisition-manifest-1';
export const ACQUISITION_MANIFEST_SCHEMA_V2='agentcv-acquisition-manifest-2';
export const ACQUISITION_MANIFEST_SCHEMAS=Object.freeze([ACQUISITION_MANIFEST_SCHEMA,ACQUISITION_MANIFEST_SCHEMA_V2]);
export const EVIDENCE_DOMAINS=Object.freeze(['real_capture','blender_sim','field_live']);
export const OBSERVABILITY_STATES=Object.freeze(['visible','estimated','ambiguous','not_observed']);
const SHA256_RE=/^[a-f0-9]{64}$/i;
const VALID_SCHEMA_VERSIONS=new Set([1,2,'1','2','1.0','2.0']);

function optionalText(value,label,max=2000){
 if(value===undefined||value===null||value==='')return undefined;
 text(value,label,max);
 return value.trim();
}

function optionalPositiveNumber(value,label){
 if(value===undefined||value===null||value==='')return undefined;
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0)throw Error(`${label} 必须是正数`);
 return value;
}

function optionalNonNegativeNumber(value,label){
 if(value===undefined||value===null||value==='')return undefined;
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error(`${label} 必须是非负数`);
 return value;
}

function optionalAngle(value,label){
 if(value===undefined||value===null||value==='')return undefined;
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>180)throw Error(`${label} 必须在 0 到 180 度之间`);
 return value;
}

function optionalFlagOrText(value,label){
 if(value===undefined||value===null||value==='')return undefined;
 if(typeof value==='boolean')return value;
 if(typeof value==='string')return text(value,label,100);
 throw Error(`${label} 必须是布尔值或简短文字`);
}

function pickDefined(obj){
 const out={};
 for(const [k,v]of Object.entries(obj))if(v!==undefined)out[k]=v;
 return out;
}

function mergeDefined(...objects){
 const out={};
 for(const src of objects){
  if(!object(src))continue;
  for(const [k,v]of Object.entries(src))if(v!==undefined&&v!==null&&v!=='')out[k]=copy(v);
 }
 return out;
}

export function captureModeToEvidenceDomain(captureMode){
 if(captureMode==='sim')return 'blender_sim';
 if(captureMode==='factory_prod')return 'field_live';
 if(captureMode==='factory_pilot'||captureMode==='lab_bench')return 'real_capture';
 return 'unspecified';
}

export function normalizeLocation(raw){
 if(raw===undefined||raw===null)return undefined;
 if(!object(raw))throw Error('产线位置 location 必须是对象');
 const out=pickDefined({
  customer:optionalText(raw.customer,'厂家 customer',200),
  workshop:optionalText(raw.workshop,'车间 workshop',200),
  line:optionalText(raw.line,'产线 line',200),
  machineId:optionalText(raw.machineId,'机台号 machineId',200),
 });
 return Object.keys(out).length?out:undefined;
}

export function normalizeHostMachine(raw){
 if(raw===undefined||raw===null)return undefined;
 if(!object(raw))throw Error('宿主整机 hostMachine 必须是对象');
 const out=pickDefined({
  name:optionalText(raw.name,'宿主设备名',200),
  type:optionalText(raw.type,'宿主设备类型',200),
  model:optionalText(raw.model,'宿主设备型号',200),
  machineId:optionalText(raw.machineId,'宿主设备编号',200),
 });
 return Object.keys(out).length?out:undefined;
}

export function normalizeVisionModule(raw){
 if(raw===undefined||raw===null)return undefined;
 if(!object(raw))throw Error('检测模组 visionModule 必须是对象');
 const out=pickDefined({
  moduleModel:optionalText(raw.moduleModel,'检测模组型号',200),
  moduleSn:optionalText(raw.moduleSn,'检测模组序列号',200),
  mountPosition:optionalText(raw.mountPosition,'模组安装位置',200),
 });
 return Object.keys(out).length?out:undefined;
}

export function normalizeLabRig(raw){
 if(raw===undefined||raw===null)return undefined;
 if(!object(raw))throw Error('实验室台架 labRig 必须是对象');
 const out=pickDefined({
  labId:optionalText(raw.labId,'实验室编号 labId',200),
  benchId:optionalText(raw.benchId,'台架编号 benchId',200),
  fixtureId:optionalText(raw.fixtureId,'夹具编号 fixtureId',200),
  moduleModel:optionalText(raw.moduleModel,'实验模组型号',200),
 });
 return Object.keys(out).length?out:undefined;
}

export function normalizeWorkpieceMeta(raw){
 if(raw===undefined||raw===null)return undefined;
 if(!object(raw))throw Error('工件信息 workpiece 必须是对象');
 const out=pickDefined({
  productSku:optionalText(raw.productSku,'料号 productSku',200),
  lotId:optionalText(raw.lotId,'批次 lotId',200),
  processStage:optionalText(raw.processStage,'工序 processStage',200),
 });
 return Object.keys(out).length?out:undefined;
}

function normalizeFixtureExtension(raw){
 if(raw===undefined||raw===null)return undefined;
 if(!object(raw))throw Error('工位扩展槽 fixtureExtension 必须是对象');
 boundedJson(raw,'工位扩展槽 fixtureExtension',64*1024);
 return copy(raw);
}

export function normalizeActiveLight(raw){
 if(!object(raw))throw Error('光源实例 activeLights 条目必须是对象');
 if(raw.type!==undefined&&raw.type!==null&&raw.type!==''&&!LIGHT_TYPES.includes(raw.type)){
  throw Error(`光源类型 type 必须是 ${LIGHT_TYPES.join(' / ')} 之一`);
 }
 if(raw.enabled!==undefined&&typeof raw.enabled!=='boolean')throw Error('光源 enabled 必须是布尔值');
 const out=pickDefined({
  lightId:optionalText(raw.lightId,'光源位 lightId',120),
  lightAssetId:optionalText(raw.lightAssetId,'光源资产 lightAssetId',200),
  model:optionalText(raw.model,'光源型号',200),
  type:raw.type||undefined,
  colorOrNm:optionalText(raw.colorOrNm,'光源颜色或波长',120),
  angleDeg:optionalAngle(raw.angleDeg,'照射角度 angleDeg'),
  controllerChannel:optionalText(raw.controllerChannel,'控制器通道 controllerChannel',100),
  intensity:optionalNonNegativeNumber(raw.intensity,'光源亮度 intensity'),
  enabled:raw.enabled,
  polarizer:optionalFlagOrText(raw.polarizer,'偏振片 polarizer'),
  diffuser:optionalFlagOrText(raw.diffuser,'漫射板 diffuser'),
  notes:optionalText(raw.notes,'光源备注',500),
 });
 if(!Object.keys(out).length)throw Error('光源实例至少需包含 lightId、lightAssetId、model 或 type 之一');
 return out;
}

export function normalizeProfileLight(raw,index=0){
 if(!object(raw))throw Error('装机光源配置必须是对象');
 if(raw.type!==undefined&&raw.type!==null&&raw.type!==''&&!LIGHT_TYPES.includes(raw.type)){
  throw Error(`装机光源类型 type 必须是 ${LIGHT_TYPES.join(' / ')} 之一`);
 }
 const lightId=optionalText(raw.lightId,'装机光源 lightId',120)||`light-${index+1}`;
 return pickDefined({
  lightId,
  lightAssetId:optionalText(raw.lightAssetId,'光源资产 lightAssetId',200),
  model:optionalText(raw.model,'光源型号',200),
  type:raw.type||undefined,
  colorOrNm:optionalText(raw.colorOrNm,'光源颜色或波长',120),
  angleDeg:optionalAngle(raw.angleDeg,'照射角度 angleDeg'),
  controllerChannel:optionalText(raw.controllerChannel,'控制器通道 controllerChannel',100),
  defaultIntensity:optionalNonNegativeNumber(raw.defaultIntensity,'默认亮度 defaultIntensity'),
  polarizer:optionalFlagOrText(raw.polarizer,'偏振片 polarizer'),
  diffuser:optionalFlagOrText(raw.diffuser,'漫射板 diffuser'),
  notes:optionalText(raw.notes,'装机光源备注',1000),
 });
}

export function normalizeProfileCamera(raw,index=0){
 if(!object(raw))throw Error('相机位配置必须是对象');
 const cameraId=optionalText(raw.cameraId,'相机位 cameraId',120)||`cam-${index+1}`;
 if(raw.calibrationStatus!==undefined&&raw.calibrationStatus!==null&&raw.calibrationStatus!==''&&!CALIBRATION_STATUSES.includes(raw.calibrationStatus)){
  throw Error('标定状态 calibrationStatus 必须是 VALID、THEORETICAL 或 UNKNOWN');
 }
 if(raw.motionMode!==undefined&&raw.motionMode!==null&&raw.motionMode!==''&&!MOTION_MODES.includes(raw.motionMode)){
  throw Error('运动拍照模式 motionMode 必须是 static 或 flying_trigger');
 }
 if(raw.lights!==undefined&&(!Array.isArray(raw.lights)||raw.lights.length>32)){
  throw Error('单相机装机光源 lights 必须是不超过 32 项的数组');
 }
 const lightIds=new Set();
 const lights=(raw.lights||[]).map((item,li)=>{
  const normalized=normalizeProfileLight(item,li);
  if(lightIds.has(normalized.lightId))throw Error(`相机 ${cameraId} 下光源 lightId 重复：${normalized.lightId}`);
  lightIds.add(normalized.lightId);
  return normalized;
 });
 return pickDefined({
  cameraId,
  role:optionalText(raw.role,'相机角色 role',200),
  cameraAssetId:optionalText(raw.cameraAssetId,'相机资产 cameraAssetId',200),
  cameraModel:optionalText(raw.cameraModel,'相机型号',200),
  lensModel:optionalText(raw.lensModel,'镜头型号',200),
  workingDistanceMm:optionalPositiveNumber(raw.workingDistanceMm,'工作距离 workingDistanceMm'),
  umPerPx:optionalPositiveNumber(raw.umPerPx,'像素当量 umPerPx'),
  calibrationStatus:raw.calibrationStatus||undefined,
  defaultExposureUs:optionalPositiveNumber(raw.defaultExposureUs,'默认曝光 defaultExposureUs'),
  defaultGainDb:optionalNonNegativeNumber(raw.defaultGainDb,'默认增益 defaultGainDb'),
  motionMode:raw.motionMode||undefined,
  lights,
  notes:optionalText(raw.notes,'相机位备注',2000),
 });
}

export function normalizeAcquisitionProfile(raw){
 boundedJson(raw,'L1 采集档案',512*1024);
 if(!object(raw))throw Error('L1 采集档案必须是对象');
 const id=text(raw.id,'采集档案 id',200);
 const name=text(raw.name,'采集档案名称',200);
 if(!CAPTURE_MODES.includes(raw.captureMode))throw Error(`采集模式 captureMode 必须是 ${CAPTURE_MODES.join(' / ')} 之一`);
 if(!DELIVERY_FORMS.includes(raw.deliveryForm))throw Error(`交付形态 deliveryForm 必须是 ${DELIVERY_FORMS.join(' / ')} 之一`);
 if(raw.cameras!==undefined&&(!Array.isArray(raw.cameras)||raw.cameras.length>64)){
  throw Error('采集档案 cameras 必须是不超过 64 项的数组');
 }
 const rawCameras=Array.isArray(raw.cameras)&&raw.cameras.length?raw.cameras:[{cameraId:'cam-1',lights:[]}];
 const camIds=new Set();
 const cameras=rawCameras.map((cam,idx)=>{
  const normalized=normalizeProfileCamera(cam,idx);
  if(camIds.has(normalized.cameraId))throw Error(`采集档案 ${id} 下相机位 cameraId 重复：${normalized.cameraId}`);
  camIds.add(normalized.cameraId);
  return normalized;
 });
 return pickDefined({
  id,
  name,
  captureMode:raw.captureMode,
  deliveryForm:raw.deliveryForm,
  location:normalizeLocation(raw.location),
  machineModel:optionalText(raw.machineModel,'整机型号 machineModel',200),
  hostMachine:normalizeHostMachine(raw.hostMachine),
  visionModule:normalizeVisionModule(raw.visionModule),
  labRig:normalizeLabRig(raw.labRig),
  cameras,
  fixtureExtension:normalizeFixtureExtension(raw.fixtureExtension),
  notes:optionalText(raw.notes,'采集档案备注',4000),
  createdAt:optionalText(raw.createdAt,'创建时间',100),
  updatedAt:optionalText(raw.updatedAt,'更新时间',100),
 });
}

export function normalizeAcquisitionProfiles(list){
 if(list===undefined||list===null)return [];
 if(!Array.isArray(list)||list.length>256)throw Error('采集档案列表 acquisitionProfiles 必须是不超过 256 项的数组');
 const ids=new Set();
 return list.map(item=>{
  const normalized=normalizeAcquisitionProfile(item);
  if(ids.has(normalized.id))throw Error(`采集档案 id 重复：${normalized.id}`);
  ids.add(normalized.id);
  return normalized;
 });
}

export function normalizeImportBatch(raw){
 boundedJson(raw,'L2 导入批次',512*1024);
 if(!object(raw))throw Error('L2 导入批次必须是对象');
 const id=text(raw.id,'导入批次 id',200);
 if(!CAPTURE_MODES.includes(raw.captureMode))throw Error(`批次 captureMode 必须是 ${CAPTURE_MODES.join(' / ')} 之一`);
 if(raw.deliveryForm!==undefined&&raw.deliveryForm!==null&&raw.deliveryForm!==''&&!DELIVERY_FORMS.includes(raw.deliveryForm)){
  throw Error(`批次 deliveryForm 必须是 ${DELIVERY_FORMS.join(' / ')} 之一`);
 }
 const defaultSplit=raw.defaultSplit===undefined||raw.defaultSplit===null||raw.defaultSplit===''?'dev':raw.defaultSplit;
 if(!DATASET_SPLITS.includes(defaultSplit))throw Error(`批次 defaultSplit 必须是 ${DATASET_SPLITS.join(' / ')} 之一`);
 if(raw.draftOnly!==undefined&&typeof raw.draftOnly!=='boolean')throw Error('批次 draftOnly 必须是布尔值');

 let overrides;
 if(raw.overrides!==undefined&&raw.overrides!==null){
  if(!object(raw.overrides))throw Error('批次 overrides 必须是对象');
  let activeLights;
  if(raw.overrides.activeLights!==undefined&&raw.overrides.activeLights!==null){
   if(!Array.isArray(raw.overrides.activeLights)||raw.overrides.activeLights.length>32)throw Error('批次 overrides.activeLights 必须是不超过 32 项的数组');
   activeLights=raw.overrides.activeLights.map(normalizeActiveLight);
  }
  const clean=pickDefined({
   cameraId:optionalText(raw.overrides.cameraId,'批次相机位 cameraId',120),
   cameraAssetId:optionalText(raw.overrides.cameraAssetId,'批次相机资产 cameraAssetId',200),
   cameraModel:optionalText(raw.overrides.cameraModel,'批次相机型号',200),
   lensModel:optionalText(raw.overrides.lensModel,'批次镜头型号',200),
   umPerPx:optionalPositiveNumber(raw.overrides.umPerPx,'批次像素当量 umPerPx'),
   exposureUs:optionalPositiveNumber(raw.overrides.exposureUs,'批次曝光 exposureUs'),
   gainDb:optionalNonNegativeNumber(raw.overrides.gainDb,'批次增益 gainDb'),
   activeLights,
  });
  if(Object.keys(clean).length)overrides=clean;
 }

 return pickDefined({
  id,
  sourceId:optionalText(raw.sourceId,'图像源 sourceId',200),
  profileId:optionalText(raw.profileId,'关联档案 profileId',200),
  captureMode:raw.captureMode,
  deliveryForm:raw.deliveryForm||undefined,
  experimentId:optionalText(raw.experimentId,'实验编号 experimentId',200),
  workpiece:normalizeWorkpieceMeta(raw.workpiece),
  location:normalizeLocation(raw.location),
  machineModel:optionalText(raw.machineModel,'整机型号 machineModel',200),
  hostMachine:normalizeHostMachine(raw.hostMachine),
  visionModule:normalizeVisionModule(raw.visionModule),
  labRig:normalizeLabRig(raw.labRig),
  fixtureExtension:normalizeFixtureExtension(raw.fixtureExtension),
  capturedAt:optionalText(raw.capturedAt,'采集时间 capturedAt',100),
  defaultSplit,
  ...(raw.draftOnly!==undefined?{draftOnly:raw.draftOnly}:{}),
  overrides,
  pathTemplateUsed:optionalText(raw.pathTemplateUsed,'路径解析模板 pathTemplateUsed',200),
  notes:optionalText(raw.notes,'批次备注',4000),
  createdAt:optionalText(raw.createdAt,'创建时间',100),
 });
}

export function normalizeImportBatches(list){
 if(list===undefined||list===null)return [];
 if(!Array.isArray(list)||list.length>1024)throw Error('导入批次列表 importBatches 必须是不超过 1024 项的数组');
 const ids=new Set();
 return list.map(item=>{
  const normalized=normalizeImportBatch(item);
  if(ids.has(normalized.id))throw Error(`导入批次 id 重复：${normalized.id}`);
  ids.add(normalized.id);
  return normalized;
 });
}

export function validateObservabilityHint(hint){
 if(!object(hint))throw Error('可观测提示格式错误');
 text(hint.aboutId,'可观测对象识别',200);
 if(!OBSERVABILITY_STATES.includes(hint.visibility))throw Error('可观测状态必须是 visible、estimated、ambiguous 或 not_observed');
 const visualProxy=optionalText(hint.visualProxy,'视觉代理量说明',1000);
 if(hint.occlusionRatio!==undefined&&(!Number.isFinite(hint.occlusionRatio)||hint.occlusionRatio<0||hint.occlusionRatio>1))throw Error('遮挡比例必须在 0 到 1 之间');
 return {
  aboutId:hint.aboutId.trim(),
  visibility:hint.visibility,
  ...(visualProxy?{visualProxy}:{}),
  ...(hint.occlusionRatio!==undefined?{occlusionRatio:hint.occlusionRatio}:{})
 };
}

export function validateAcquisitionContext(ctx){
 if(ctx===undefined)return {};
 if(!object(ctx))throw Error('成像工况（acquisitionContext）必须是对象');
 const out={};
 for(const [key,label,max]of [
  ['camera','相机配置',500],
  ['lens','镜头配置',500],
  ['lighting','光源工况',1000],
  ['station','工位或场景',500],
  ['batch','批次或仿真组',500],
  ['notes','工况说明',4000]
 ]){
  const v=optionalText(ctx[key],label,max);
  if(v!==undefined)out[key]=v;
 }
 if(ctx.calibration!==undefined){
  if(!object(ctx.calibration))throw Error('标定信息格式错误');
  const cal={};
  if(ctx.calibration.status!==undefined){
   if(!['VALID','THEORETICAL','UNKNOWN'].includes(ctx.calibration.status))throw Error('标定状态必须是 VALID、THEORETICAL 或 UNKNOWN');
   cal.status=ctx.calibration.status;
  }
  for(const k of ['mmPerPixelX','mmPerPixelY']){
   if(ctx.calibration[k]!==undefined){
    if(!Number.isFinite(ctx.calibration[k])||ctx.calibration[k]<=0)throw Error(`${k} 必须是正数`);
    cal[k]=ctx.calibration[k];
   }
  }
  const ref=optionalText(ctx.calibration.ref,'标定来源',500);
  if(ref)cal.ref=ref;
  out.calibration=cal;
 }
 return out;
}

export function validateSimulationGroundTruth(gt,evidenceDomain){
 if(gt===undefined||gt===null)return undefined;
 if(evidenceDomain!=='blender_sim')throw Error('只有 blender_sim 仿真域样本可以附带 simulationGroundTruth；真实采图不得使用仿真真值');
 if(!object(gt))throw Error('仿真真值（simulationGroundTruth）必须是对象');
 if(gt.scope!==undefined&&gt.scope!=='SIMULATION_ONLY_NOT_PRODUCTION_ACCEPTANCE')throw Error('仿真真值 scope 必须为 SIMULATION_ONLY_NOT_PRODUCTION_ACCEPTANCE');
 const out={scope:'SIMULATION_ONLY_NOT_PRODUCTION_ACCEPTANCE'};
 for(const [key,label,max]of [
  ['cadVersion','3D 模型版本',200],
  ['objectMaskPath','对象投影掩膜路径',1000],
  ['defectMaskPath','瑕疵投影掩膜路径',1000],
  ['expectedCategory','仿真预期类别',200]
 ]){
  const v=optionalText(gt[key],label,max);
  if(v!==undefined)out[key]=v;
 }
 if(gt.pose3d!==undefined){if(!object(gt.pose3d))throw Error('pose3d 必须是对象');out.pose3d=copy(gt.pose3d);}
 if(gt.geometricDeviations!==undefined){if(!object(gt.geometricDeviations))throw Error('geometricDeviations 必须是对象');out.geometricDeviations=copy(gt.geometricDeviations);}
 if(gt.injectedDefects!==undefined){
  if(!Array.isArray(gt.injectedDefects)||gt.injectedDefects.length>64)throw Error('injectedDefects 必须是不超过 64 项的数组');
  out.injectedDefects=copy(gt.injectedDefects);
 }
 return out;
}

export function normalizeImageAcquisition(value,{defaultDomain=null}={}){
 boundedJson(value,'成像接入元数据',256*1024);
 if(!object(value))throw Error('成像接入元数据必须是对象');

 const captureMode=value.captureMode!==undefined&&value.captureMode!==null&&value.captureMode!==''?value.captureMode:undefined;
 if(captureMode!==undefined&&!CAPTURE_MODES.includes(captureMode)){
  throw Error(`captureMode 必须是 ${CAPTURE_MODES.join(' / ')} 之一`);
 }
 const hasInheritedContext=Boolean(
  optionalText(value.batchId,'batchId',200)
  ||optionalText(value.profileId,'profileId',200)
  ||value.schemaVersion===2
  ||value.schemaVersion==='2'
  ||value.schemaVersion==='2.0'
 );
 const inferredDomain=captureMode?captureModeToEvidenceDomain(captureMode):null;
 const evidenceDomain=value.evidenceDomain||inferredDomain||defaultDomain||undefined;
 if(evidenceDomain!==undefined&&!EVIDENCE_DOMAINS.includes(evidenceDomain))throw Error('evidenceDomain 必须是 real_capture、blender_sim 或 field_live');
 if(evidenceDomain===undefined&&!hasInheritedContext)throw Error('evidenceDomain 必须是 real_capture、blender_sim 或 field_live');
 if(captureMode==='sim'&&evidenceDomain!=='blender_sim')throw Error('captureMode 为 sim 时，evidenceDomain 必须为 blender_sim；仿真样本不得标记为实采');
 if(captureMode&&captureMode!=='sim'&&evidenceDomain==='blender_sim')throw Error('evidenceDomain 为 blender_sim 时，captureMode 必须为 sim');

 if(value.schemaVersion!==undefined&&value.schemaVersion!==null&&value.schemaVersion!==''&&!VALID_SCHEMA_VERSIONS.has(value.schemaVersion)){
  throw Error('schemaVersion 必须是 1 或 2');
 }
 const deliveryForm=value.deliveryForm!==undefined&&value.deliveryForm!==null&&value.deliveryForm!==''?value.deliveryForm:undefined;
 if(deliveryForm!==undefined&&!DELIVERY_FORMS.includes(deliveryForm)){
  throw Error(`deliveryForm 必须是 ${DELIVERY_FORMS.join(' / ')} 之一`);
 }
 const labelStatus=value.labelStatus!==undefined&&value.labelStatus!==null&&value.labelStatus!==''?value.labelStatus:undefined;
 if(labelStatus!==undefined&&!LABEL_STATUSES.includes(labelStatus)){
  throw Error(`labelStatus 必须是 ${LABEL_STATUSES.join(' / ')} 之一`);
 }
 const split=value.split!==undefined&&value.split!==null&&value.split!==''?value.split:undefined;
 if(split!==undefined&&!DATASET_SPLITS.includes(split)){
  throw Error(`split 必须是 ${DATASET_SPLITS.join(' / ')} 之一`);
 }
 if(value.metadataComplete!==undefined&&typeof value.metadataComplete!=='boolean'){
  throw Error('metadataComplete 必须是布尔值');
 }

 const manifestId=optionalText(value.manifestId,'manifestId',200);
 const fileName=optionalText(value.fileName,'fileName',500);
 const imageId=optionalText(value.imageId,'imageId',200);
 if(value.sha256!==undefined&&!SHA256_RE.test(String(value.sha256)))throw Error('成像清单 sha256 必须是 64 位十六进制哈希');
 const conditionIds=value.conditionIds!==undefined?strings(value.conditionIds,'conditionIds',64):undefined;
 const nuisanceTags=value.nuisanceTags!==undefined?strings(value.nuisanceTags,'nuisanceTags',64):undefined;
 let observabilityHints;
 if(value.observabilityHints!==undefined){
  if(!Array.isArray(value.observabilityHints)||value.observabilityHints.length>64)throw Error('observabilityHints 必须是不超过 64 项的数组');
  observabilityHints=value.observabilityHints.map(validateObservabilityHint);
 }
 let activeLights;
 if(value.activeLights!==undefined&&value.activeLights!==null){
  if(!Array.isArray(value.activeLights)||value.activeLights.length>32)throw Error('activeLights 必须是不超过 32 项的数组');
  activeLights=value.activeLights.map(normalizeActiveLight);
 }

 const acquisitionContext=validateAcquisitionContext(value.acquisitionContext);
 const simulationGroundTruth=validateSimulationGroundTruth(value.simulationGroundTruth,evidenceDomain);

 const v2Fields=pickDefined({
  schemaVersion:value.schemaVersion!==undefined&&value.schemaVersion!==null&&value.schemaVersion!==''?value.schemaVersion:undefined,
  batchId:optionalText(value.batchId,'batchId',200),
  profileId:optionalText(value.profileId,'profileId',200),
  captureMode,
  deliveryForm,
  cameraId:optionalText(value.cameraId,'cameraId',120),
  cameraAssetId:optionalText(value.cameraAssetId,'cameraAssetId',200),
  workpieceInstanceId:optionalText(value.workpieceInstanceId,'workpieceInstanceId',200),
  captureSlot:optionalText(value.captureSlot,'captureSlot',200),
  activeLights:activeLights&&activeLights.length?activeLights:undefined,
  exposureUs:optionalPositiveNumber(value.exposureUs,'exposureUs'),
  gainDb:optionalNonNegativeNumber(value.gainDb,'gainDb'),
  capturedAt:optionalText(value.capturedAt,'capturedAt',100),
  workpiece:normalizeWorkpieceMeta(value.workpiece),
  location:normalizeLocation(value.location),
  machineModel:optionalText(value.machineModel,'machineModel',200),
  hostMachine:normalizeHostMachine(value.hostMachine),
  visionModule:normalizeVisionModule(value.visionModule),
  labRig:normalizeLabRig(value.labRig),
  fixtureExtension:normalizeFixtureExtension(value.fixtureExtension),
  labelStatus,
  metadataComplete:value.metadataComplete,
  split,
 });

 return {
  ...(evidenceDomain?{evidenceDomain}:{}),
  ...(manifestId?{manifestId}:{}),
  ...(imageId?{imageId}:{}),
  ...(fileName?{fileName}:{}),
  ...(value.sha256?{sha256:String(value.sha256).toLowerCase()}:{}),
  ...(Object.keys(acquisitionContext).length?{acquisitionContext}:{}),
  ...(conditionIds?{conditionIds}:{}),
  ...(nuisanceTags?{nuisanceTags}:{}),
  ...(observabilityHints?{observabilityHints}:{}),
  ...(simulationGroundTruth?{simulationGroundTruth}:{}),
  ...v2Fields,
 };
}

export function validateAcquisitionManifest(manifest){
 boundedJson(manifest,'成像接入清单',4*1024*1024);
 if(!object(manifest)||!ACQUISITION_MANIFEST_SCHEMAS.includes(manifest.schema)){
  throw Error(`成像接入清单 schema 必须是 ${ACQUISITION_MANIFEST_SCHEMA} 或 ${ACQUISITION_MANIFEST_SCHEMA_V2}`);
 }
 const isV2=manifest.schema===ACQUISITION_MANIFEST_SCHEMA_V2;
 text(manifest.manifestId,'manifestId',200);
 if(!EVIDENCE_DOMAINS.includes(manifest.evidenceDomain))throw Error('清单 evidenceDomain 必须是 real_capture、blender_sim 或 field_live');
 const projectRef=optionalText(manifest.projectRef,'projectRef',200);
 const sourceTool=optionalText(manifest.sourceTool,'sourceTool',200);
 const createdAt=optionalText(manifest.createdAt,'createdAt',100)||new Date().toISOString();
 if(!Array.isArray(manifest.items)||!manifest.items.length||manifest.items.length>4096)throw Error('成像清单 items 必须为 1–4096 项数组');

 const hardwareCatalog=isV2&&manifest.hardwareCatalog!==undefined?normalizeHardwareCatalog(manifest.hardwareCatalog):undefined;
 const profiles=isV2&&manifest.profiles!==undefined?normalizeAcquisitionProfiles(manifest.profiles):undefined;
 const batches=isV2&&manifest.batches!==undefined?normalizeImportBatches(manifest.batches):undefined;
 const defaultProfileId=isV2?optionalText(manifest.defaultProfileId,'defaultProfileId',200):undefined;
 const defaultBatchId=isV2?optionalText(manifest.defaultBatchId,'defaultBatchId',200):undefined;

 const items=manifest.items.map(item=>{
  const enriched=isV2?{
   schemaVersion:item?.schemaVersion??2,
   ...(defaultProfileId&&!item?.profileId?{profileId:defaultProfileId}:{}),
   ...(defaultBatchId&&!item?.batchId?{batchId:defaultBatchId}:{}),
   ...item,
  }:item;
  const normalized=normalizeImageAcquisition(enriched,{defaultDomain:manifest.evidenceDomain});
  if(!normalized.fileName&&!normalized.imageId)throw Error('清单每项必须至少包含 fileName 或 imageId');
  if(!normalized.sha256)throw Error('清单每项必须包含 64 位 sha256 内容身份');
  return normalized;
 });
 return {
  schema:manifest.schema,
  manifestId:manifest.manifestId.trim(),
  ...(projectRef?{projectRef}:{}),
  ...(sourceTool?{sourceTool}:{}),
  evidenceDomain:manifest.evidenceDomain,
  createdAt,
  ...(hardwareCatalog?{hardwareCatalog}:{}),
  ...(profiles?{profiles}:{}),
  ...(batches?{batches}:{}),
  ...(defaultProfileId?{defaultProfileId}:{}),
  ...(defaultBatchId?{defaultBatchId}:{}),
  items
 };
}

export function imageEvidenceDomain(imageRecord,project=null){
 const domain=imageRecord?.acquisition?.evidenceDomain||imageRecord?.evidenceDomain;
 if(EVIDENCE_DOMAINS.includes(domain))return domain;
 const mode=imageRecord?.acquisition?.captureMode;
 if(CAPTURE_MODES.includes(mode))return captureModeToEvidenceDomain(mode);
 if(project&&imageRecord?.acquisition){
  const data=projectDataOf(project);
  const batch=imageRecord.acquisition.batchId?(data.importBatches||[]).find(b=>b?.id===imageRecord.acquisition.batchId):null;
  const profileId=imageRecord.acquisition.profileId||batch?.profileId;
  const profile=profileId?(data.acquisitionProfiles||[]).find(p=>p?.id===profileId):null;
  const inheritedMode=batch?.captureMode||profile?.captureMode;
  if(CAPTURE_MODES.includes(inheritedMode))return captureModeToEvidenceDomain(inheritedMode);
 }
 return 'unspecified';
}

export function summarizeEvidenceDomains(domains){
 const counts={real_capture:0,blender_sim:0,field_live:0,unspecified:0};
 for(const raw of domains){
  const key=EVIDENCE_DOMAINS.includes(raw)?raw:'unspecified';
  counts[key]++;
 }
 const total=domains.length;
 const containsSimulation=counts.blender_sim>0;
 return {
  counts,
  total,
  containsSimulation,
  eligibleForFormalAcceptance:total>0&&!containsSimulation,
  scope:containsSimulation
   ?'包含 Blender 仿真样本（blender_sim）：可用于光学验证、视觉代理量核对与开发回归，不得作为正式实采保留验收或发布依据。'
   :'不含仿真样本；统计结果仅代表当前固定样本观察。'
 };
}

function projectDataOf(project){
 if(!project)return {};
 return project.data&&typeof project.data==='object'?project.data:project;
}

function resolveImageRecord(project,image){
 if(!image)return null;
 if(typeof image==='string'){
  if(typeof project?.imageRecord==='function')return project.imageRecord(image)||null;
  const data=projectDataOf(project);
  return (data.images||[]).find(i=>i.id===image)||null;
 }
 return image;
}

function enrichLight(entry,profileLights,catalog){
 const matchedProfile=
  (entry.lightId&&profileLights.find(l=>l.lightId===entry.lightId))||
  (entry.lightAssetId&&profileLights.find(l=>l.lightAssetId===entry.lightAssetId))||
  (entry.type&&profileLights.filter(l=>l.type===entry.type).length===1?profileLights.find(l=>l.type===entry.type):null)||
  null;
 const assetId=entry.lightAssetId||matchedProfile?.lightAssetId||null;
 const catalogLight=assetId
  ?findLightAsset(catalog,assetId)
  :((entry.model||matchedProfile?.model)?findLightAsset(catalog,{model:entry.model||matchedProfile.model}):null);

 return pickDefined({
  lightId:entry.lightId??matchedProfile?.lightId,
  lightAssetId:assetId??catalogLight?.id,
  name:catalogLight?.name,
  vendor:catalogLight?.vendor,
  model:entry.model??matchedProfile?.model??catalogLight?.model,
  type:entry.type??matchedProfile?.type??catalogLight?.type,
  colorOrNm:entry.colorOrNm??matchedProfile?.colorOrNm??catalogLight?.colorOrNm,
  angleDeg:entry.angleDeg??matchedProfile?.angleDeg??catalogLight?.defaultAngleDeg,
  controllerChannel:entry.controllerChannel??matchedProfile?.controllerChannel,
  controllerType:catalogLight?.controllerType,
  intensity:entry.intensity??matchedProfile?.defaultIntensity,
  enabled:entry.enabled!==false,
  polarizer:entry.polarizer??matchedProfile?.polarizer??catalogLight?.polarizer,
  diffuser:entry.diffuser??matchedProfile?.diffuser??catalogLight?.diffuser,
  notes:entry.notes??matchedProfile?.notes??catalogLight?.notes,
 });
}

/**
 * Resolve effective per-image acquisition context by inheriting
 * HardwareCatalog -> L1 AcquisitionProfile -> L2 ImportBatch -> L3 ImageAcquisition.
 */
export function resolveEffectiveImageAcquisition(project,image){
 const record=resolveImageRecord(project,image);
 if(!record)return null;
 const data=projectDataOf(project);
 const catalog=data.hardwareCatalog?normalizeHardwareCatalog(data.hardwareCatalog):normalizeHardwareCatalog(null);
 const profiles=Array.isArray(data.acquisitionProfiles)?data.acquisitionProfiles:[];
 const batches=Array.isArray(data.importBatches)?data.importBatches:[];
 const acq=object(record.acquisition)?record.acquisition:{};

 const batch=acq.batchId?batches.find(b=>b?.id===acq.batchId)||null:null;
 const profileId=acq.profileId||batch?.profileId||null;
 const profile=profileId?profiles.find(p=>p?.id===profileId)||null:null;

 const cameraId=acq.cameraId||batch?.overrides?.cameraId||profile?.cameras?.[0]?.cameraId||'cam-1';
 const profileCamera=profile?.cameras?.find(c=>c.cameraId===cameraId)
  ||(profile?.cameras?.length===1&&!acq.cameraId&&!batch?.overrides?.cameraId?profile.cameras[0]:null);

 const cameraAssetId=acq.cameraAssetId||batch?.overrides?.cameraAssetId||profileCamera?.cameraAssetId||null;
 const cameraAsset=cameraAssetId
  ?findCameraAsset(catalog,cameraAssetId)
  :((batch?.overrides?.cameraModel||profileCamera?.cameraModel)?findCameraAsset(catalog,{model:batch?.overrides?.cameraModel||profileCamera?.cameraModel}):null);

 const captureMode=acq.captureMode??batch?.captureMode??profile?.captureMode
  ??(acq.evidenceDomain==='blender_sim'?'sim':acq.evidenceDomain==='field_live'?'factory_prod':null);
 const evidenceDomain=acq.evidenceDomain
  ||(captureMode?captureModeToEvidenceDomain(captureMode):imageEvidenceDomain(record));
 const deliveryForm=acq.deliveryForm??batch?.deliveryForm??profile?.deliveryForm
  ??(captureMode==='lab_bench'?'lab_bench':null);

 const location=mergeDefined(profile?.location,batch?.location,acq.location);
 const machineModel=acq.machineModel??batch?.machineModel??profile?.machineModel??null;
 const hostMachine=mergeDefined(profile?.hostMachine,batch?.hostMachine,acq.hostMachine);
 const visionModule=mergeDefined(profile?.visionModule,batch?.visionModule,acq.visionModule);
 const labRig=mergeDefined(profile?.labRig,batch?.labRig,acq.labRig);
 const workpiece=mergeDefined(batch?.workpiece,acq.workpiece);
 const fixtureExtension=mergeDefined(profile?.fixtureExtension,batch?.fixtureExtension,acq.fixtureExtension);

 const profileLights=Array.isArray(profileCamera?.lights)?profileCamera.lights:[];
 let activeLights=[];
 if(Array.isArray(acq.activeLights)&&acq.activeLights.length){
  activeLights=acq.activeLights.map(item=>enrichLight(item,profileLights,catalog));
 }else if(Array.isArray(batch?.overrides?.activeLights)&&batch.overrides.activeLights.length){
  activeLights=batch.overrides.activeLights.map(item=>enrichLight(item,profileLights,catalog));
 }else if(profileLights.length){
  activeLights=profileLights.map(item=>enrichLight({...item,intensity:item.defaultIntensity,enabled:true},profileLights,catalog));
 }

 const legacyCalUmPerPx=Number.isFinite(acq.acquisitionContext?.calibration?.mmPerPixelX)
  ?acq.acquisitionContext.calibration.mmPerPixelX*1000
  :undefined;
 const camera=pickDefined({
  cameraId,
  role:profileCamera?.role,
  cameraAssetId:cameraAsset?.id??cameraAssetId??undefined,
  vendor:cameraAsset?.vendor,
  name:cameraAsset?.name,
  cameraModel:batch?.overrides?.cameraModel??profileCamera?.cameraModel??cameraAsset?.model??acq.acquisitionContext?.camera,
  sensor:cameraAsset?.sensor?copy(cameraAsset.sensor):undefined,
  lensModel:batch?.overrides?.lensModel??profileCamera?.lensModel??cameraAsset?.defaultLens?.model??acq.acquisitionContext?.lens,
  defaultLens:cameraAsset?.defaultLens?copy(cameraAsset.defaultLens):undefined,
  workingDistanceMm:profileCamera?.workingDistanceMm??cameraAsset?.workingDistanceMm,
  umPerPx:batch?.overrides?.umPerPx??profileCamera?.umPerPx??cameraAsset?.calibration?.umPerPx??legacyCalUmPerPx,
  calibrationStatus:profileCamera?.calibrationStatus??cameraAsset?.calibration?.status??acq.acquisitionContext?.calibration?.status,
  motionMode:profileCamera?.motionMode,
 });

 const exposureUs=acq.exposureUs??batch?.overrides?.exposureUs??profileCamera?.defaultExposureUs??null;
 const gainDb=acq.gainDb??batch?.overrides?.gainDb??profileCamera?.defaultGainDb??null;
 const split=acq.split??batch?.defaultSplit??null;
 const draftOnly=Boolean(batch?.draftOnly);
 const capturedAt=acq.capturedAt??batch?.capturedAt??null;
 const labelStatus=acq.labelStatus??(record.expected?.provenance?.status==='confirmed'?'human_confirmed':'unlabeled');

 return {
  imageId:record.id||acq.imageId||null,
  fileName:record.name||acq.fileName||null,
  schemaVersion:acq.schemaVersion??(profile||batch?2:1),
  evidenceDomain,
  captureMode,
  deliveryForm,
  split,
  draftOnly,
  experimentId:batch?.experimentId??null,
  capturedAt,
  cameraId,
  camera,
  exposureUs,
  gainDb,
  activeLights,
  workpieceInstanceId:acq.workpieceInstanceId??null,
  captureSlot:acq.captureSlot??null,
  workpiece:Object.keys(workpiece).length?workpiece:null,
  location:Object.keys(location).length?location:null,
  machineModel,
  hostMachine:Object.keys(hostMachine).length?hostMachine:null,
  visionModule:Object.keys(visionModule).length?visionModule:null,
  labRig:Object.keys(labRig).length?labRig:null,
  fixtureExtension:Object.keys(fixtureExtension).length?fixtureExtension:null,
  labelStatus,
  metadataComplete:typeof acq.metadataComplete==='boolean'?acq.metadataComplete:undefined,
  acquisitionContext:acq.acquisitionContext?copy(acq.acquisitionContext):null,
  conditionIds:acq.conditionIds?copy(acq.conditionIds):[],
  nuisanceTags:acq.nuisanceTags?copy(acq.nuisanceTags):[],
  observabilityHints:acq.observabilityHints?copy(acq.observabilityHints):[],
  ...(acq.simulationGroundTruth?{simulationGroundTruth:copy(acq.simulationGroundTruth)}:{}),
  sources:{
   profileId:profile?.id||null,
   batchId:batch?.id||null,
   cameraAssetId:cameraAsset?.id||null,
   lightAssetIds:[...new Set(activeLights.map(l=>l.lightAssetId).filter(Boolean))],
  },
 };
}

/**
 * Audit whether an image meets core metadata requirements for entering
 * holdout_acceptance. Draft/dev usage is never hard-blocked.
 */
export function validateHoldoutReadiness(project,image){
 const effective=resolveEffectiveImageAcquisition(project,image);
 if(!effective){
  return {
   ready:false,
   missing:[{field:'image',code:'IMAGE_NOT_FOUND',message:'图片记录不存在'}],
   missingFields:['image'],
   warnings:[],
   effective:null,
  };
 }

 const missing=[];
 const warnings=[];
 const addMissing=(field,code,message)=>missing.push({field,code,message});

 if(effective.evidenceDomain==='blender_sim'||effective.captureMode==='sim'){
  addMissing('evidenceDomain','SIMULATION_NOT_ALLOWED_IN_HOLDOUT','仿真样本（sim / blender_sim）严禁进入保留验收集（holdout_acceptance）');
 }

 if(!effective.captureMode){
  addMissing('captureMode','MISSING_CAPTURE_MODE','缺少采集模式（captureMode）');
 }

 const isLab=effective.captureMode==='lab_bench'||effective.deliveryForm==='lab_bench';
 const isEmbedded=effective.deliveryForm==='embedded_module';

 if(isLab){
  const rig=effective.labRig;
  if(!rig||(!rig.labId&&!rig.benchId&&!rig.fixtureId&&!rig.moduleModel)){
   addMissing('labRig','MISSING_LAB_RIG','实验室场景缺少台架/夹具信息（labRig）');
  }
 }else if(isEmbedded){
  const loc=effective.location;
  const host=effective.hostMachine;
  const hasLocation=Boolean(loc&&(loc.customer||loc.workshop||loc.line||loc.machineId));
  const hasHost=Boolean(host&&(host.name||host.model||host.machineId));
  if(!hasLocation&&!hasHost){
   addMissing('location','MISSING_LOCATION','嵌入式模组产线场景缺少厂区/产线位置或宿主设备信息');
  }
  const mod=effective.visionModule;
  if(!mod||(!mod.moduleModel&&!mod.moduleSn)){
   addMissing('visionModule','MISSING_VISION_MODULE','嵌入式模组场景缺少检测模组型号或序列号（visionModule）');
  }
 }else if(effective.captureMode!=='sim'){
  const loc=effective.location;
  if(!loc||(!loc.customer&&!loc.workshop&&!loc.line&&!loc.machineId)){
   addMissing('location','MISSING_LOCATION','产线场景缺少厂家/车间/产线/机台位置信息（location）');
  }
 }

 if(!effective.workpiece?.productSku){
  addMissing('workpiece.productSku','MISSING_PRODUCT_SKU','缺少工件料号（workpiece.productSku）');
 }
 if(!effective.workpiece?.lotId){
  addMissing('workpiece.lotId','MISSING_LOT_ID','缺少工件批次号（workpiece.lotId）');
 }

 const needsExplicitOptics=isLab||!effective.sources.profileId;
 if(needsExplicitOptics){
  const hasCamera=Boolean(effective.camera?.cameraModel||effective.camera?.cameraAssetId||effective.acquisitionContext?.camera);
  if(!hasCamera){
   addMissing('camera','MISSING_CAMERA_INFO','实验室或未关联 L1 采集档案时需填写相机型号/资源');
  }
  const hasLighting=Boolean((effective.activeLights&&effective.activeLights.length>0)||effective.acquisitionContext?.lighting);
  if(!hasLighting){
   addMissing('activeLights','MISSING_LIGHTING_INFO','实验室或未关联 L1 采集档案时需填写光源工况（activeLights）');
  }
  if(!(Number.isFinite(effective.exposureUs)&&effective.exposureUs>0)){
   addMissing('exposureUs','MISSING_EXPOSURE_US','实验室或未关联 L1 采集档案时需填写曝光时间（exposureUs）');
  }
 }

 if(effective.draftOnly){
  warnings.push({field:'draftOnly',code:'DRAFT_BATCH',message:'该样本来自草稿快速导入批次，进入保留验收前建议人工复核标签'});
 }

 return {
  ready:missing.length===0,
  missing,
  missingFields:missing.map(m=>m.field),
  warnings,
  effective,
 };
}
