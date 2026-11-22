import {copy,object,text,strings,boundedJson} from './understanding-utils.js';

export const ACQUISITION_MANIFEST_SCHEMA='agentcv-acquisition-manifest-1';
export const EVIDENCE_DOMAINS=Object.freeze(['real_capture','blender_sim','field_live']);
export const OBSERVABILITY_STATES=Object.freeze(['visible','estimated','ambiguous','not_observed']);
const SHA256_RE=/^[a-f0-9]{64}$/i;

function optionalText(value,label,max=2000){
 if(value===undefined||value===null||value==='')return undefined;
 text(value,label,max);
 return value.trim();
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
 const evidenceDomain=value.evidenceDomain||defaultDomain;
 if(!EVIDENCE_DOMAINS.includes(evidenceDomain))throw Error('evidenceDomain 必须是 real_capture、blender_sim 或 field_live');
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
 const acquisitionContext=validateAcquisitionContext(value.acquisitionContext);
 const simulationGroundTruth=validateSimulationGroundTruth(value.simulationGroundTruth,evidenceDomain);
 return {
  evidenceDomain,
  ...(manifestId?{manifestId}:{}),
  ...(imageId?{imageId}:{}),
  ...(fileName?{fileName}:{}),
  ...(value.sha256?{sha256:String(value.sha256).toLowerCase()}:{}),
  ...(Object.keys(acquisitionContext).length?{acquisitionContext}:{}),
  ...(conditionIds?{conditionIds}:{}),
  ...(nuisanceTags?{nuisanceTags}:{}),
  ...(observabilityHints?{observabilityHints}:{}),
  ...(simulationGroundTruth?{simulationGroundTruth}:{})
 };
}

export function validateAcquisitionManifest(manifest){
 boundedJson(manifest,'成像接入清单',4*1024*1024);
 if(!object(manifest)||manifest.schema!==ACQUISITION_MANIFEST_SCHEMA)throw Error(`成像接入清单 schema 必须是 ${ACQUISITION_MANIFEST_SCHEMA}`);
 text(manifest.manifestId,'manifestId',200);
 if(!EVIDENCE_DOMAINS.includes(manifest.evidenceDomain))throw Error('清单 evidenceDomain 必须是 real_capture、blender_sim 或 field_live');
 const projectRef=optionalText(manifest.projectRef,'projectRef',200);
 const sourceTool=optionalText(manifest.sourceTool,'sourceTool',200);
 const createdAt=optionalText(manifest.createdAt,'createdAt',100)||new Date().toISOString();
 if(!Array.isArray(manifest.items)||!manifest.items.length||manifest.items.length>4096)throw Error('成像清单 items 必须为 1–4096 项数组');
 const items=manifest.items.map(item=>{
  const normalized=normalizeImageAcquisition(item,{defaultDomain:manifest.evidenceDomain});
  if(!normalized.fileName&&!normalized.imageId)throw Error('清单每项必须至少包含 fileName 或 imageId');
  if(!normalized.sha256)throw Error('清单每项必须包含 64 位 sha256 内容身份');
  return normalized;
 });
 return {
  schema:ACQUISITION_MANIFEST_SCHEMA,
  manifestId:manifest.manifestId.trim(),
  ...(projectRef?{projectRef}:{}),
  ...(sourceTool?{sourceTool}:{}),
  evidenceDomain:manifest.evidenceDomain,
  createdAt,
  items
 };
}

export function imageEvidenceDomain(imageRecord){
 const domain=imageRecord?.acquisition?.evidenceDomain||imageRecord?.evidenceDomain;
 return EVIDENCE_DOMAINS.includes(domain)?domain:'unspecified';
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
