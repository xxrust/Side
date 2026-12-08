// Immutable calculated objects + versioned display references. Raster previews
// are optional; these objects retain their actual run/step/image coordinates.
const clone=v=>JSON.parse(JSON.stringify(v)),list=v=>Array.isArray(v)?v:[],finite=Number.isFinite;
const fail=s=>{throw Error(s)};
const identity=v=>typeof v==='string'&&v.length>0&&v.length<500;
import layerContract from '../scripts/structured-layers-contract.json' with {type:'json'};
export const structuredLayersContract=layerContract;
const layerRules=layerContract['x-agentcv'];
export class StructuredLayerContractError extends Error{
 constructor(code,path,message,hint,type){super(`${code} at ${path}: ${message}；${hint}`);this.name='StructuredLayerContractError';this.code=code;this.details={code,path,message,hint,type,contract:layerContract.$id};}
}
const invalid=(path,message,hint,type,code='STRUCTURED_LAYER_INVALID')=>{throw new StructuredLayerContractError(code,path,message,hint,type)};
export function normalizeStructuredLayers(run,project,{isolateInvalid=false,diagnostics=[]}={}){
 const data=project.data||project,known=new Set(list(data.images).map(i=>i.id)),inputs=list(run.sourceBinding?.images).map(i=>i.imageId),inputIds=new Set(inputs.length?inputs:list(run.inputs).map(i=>i.id)),ids=new Set();
 const recordError=(error,layer)=>{if(!isolateInvalid)throw error;diagnostics.push({...error.details,code:error.code||'STRUCTURED_LAYER_INVALID',message:error.message,runId:run.runId,layerId:layer?.id||null,stepId:layer?.stepId||null});};
 const layers=run.structuredLayers??[];
 if(!Array.isArray(layers)||layers.length>layerRules.limits.layers){recordError(new StructuredLayerContractError('STRUCTURED_LAYER_INVALID','structuredLayers','结构图层必须是最多256笔的数组','使用共享契约所定义的layer records'));return [];}
 const normalized=[];
 for(const [li,layer]of layers.entries())try{
  const p=`structuredLayers[${li}]`;if(!layer||typeof layer!=='object')invalid(p,'图层必须是对象','提供id/sourceId/imageId/stepId/objects');
  for(const key of ['id','sourceId','imageId','stepId'])if(!identity(layer[key]))invalid(`${p}.${key}`,'缺少有效识别','使用真实输入与实际执行step instanceId');
  if(ids.has(layer.id))invalid(p+'.id','图层识别重复','每次run使用唯一layer id');
  for(const key of ['imageId','sourceId'])if(!known.has(layer[key])||inputIds.size&&!inputIds.has(layer[key]))invalid(`${p}.${key}`,'图层来源不属于本次原图输入','使用image_records[i]["id"]，不是文件名或资产ID');
  const nodes=list(run.procedureTrace?.nodes),matches=nodes.filter(n=>n.instanceId===layer.stepId||n.id===layer.stepId);if(nodes.length&&(matches.length!==1||['SKIPPED','BLOCKED'].includes(matches[0].status)))invalid(p+'.stepId','找不到唯一真实执行步骤','重复step id请使用instanceId（例如 contour#2）');
  if(!Array.isArray(layer.objects)||layer.objects.length>layerRules.limits.objectsPerLayer)invalid(p+'.objects','对象须为最多20000笔的数组','按图层拆分过大的对象集合');
  const objectIds=new Set();const objects=layer.objects.map((o,oi)=>{
   const op=`${p}.objects[${oi}]`;if(!o||!identity(o.id)||objectIds.has(o.id))invalid(op+'.id','对象识别无效或重复','每层对象必须有唯一id');objectIds.add(o.id);
   if(!layerRules.objectTypes.includes(o.type))invalid(op+'.type','不支持此结构对象类型','多边形请用roi + geometry.points；支持 '+layerRules.objectTypes.join(', '),o.type,'STRUCTURED_LAYER_TYPE');
   const g=o.geometry,c=o.coordinateSpace;if(!g||typeof g!=='object')invalid(op+'.geometry','缺少几何对象','按共享契约提供geometry',o.type);
   if(!c||!known.has(c.imageId)||inputIds.size&&!inputIds.has(c.imageId))invalid(op+'.coordinateSpace.imageId','缺少真实原图坐标','提供coordinateSpace:{imageId:真实输入id}，跨图另须明确坐标变换',o.type);
   if(c.kind!==undefined&&c.kind!=='original-image-pixels'||c.unit!==undefined&&c.unit!=='px')invalid(op+'.coordinateSpace','必须使用原图像素坐标','kind=original-image-pixels, unit=px',o.type);
   if(c.imageId!==layer.imageId&&!c.transform)invalid(op+'.coordinateSpace.transform','跨图对象缺少坐标变换','提供明确可逆affine6坐标变换',o.type);
   if(c.transform!==undefined&&(!Array.isArray(c.transform)||c.transform.length!==6||!c.transform.every(finite)||Math.abs(c.transform[0]*c.transform[3]-c.transform[1]*c.transform[2])<1e-12))invalid(op+'.coordinateSpace.transform','坐标变换无效','必须是可逆affine6坐标变换',o.type);
   const point=(v,path)=>{if(!finite(v?.x)||!finite(v?.y))invalid(path,'坐标必须是有限x/y','使用原图像素{x,y}',o.type)};
   if(g.points!==undefined){if(!Array.isArray(g.points)||g.points.length>layerRules.limits.pointsPerObject)invalid(op+'.geometry.points','无效点数组','最多100000个{x,y}',o.type);g.points.forEach((v,i)=>point(v,`${op}.geometry.points[${i}]`));}
   for(const [field,spec]of Object.entries(layerRules.geometry[o.type])){const value=g[field],gp=`${op}.geometry.${field}`;
    if(field==='points'){if(!Array.isArray(value)||value.length<spec.minItems||value.length>spec.maxItems)invalid(gp,'对象点数无效',`需要${spec.minItems}..${spec.maxItems}个实测点；不可使用from/to代替points`,o.type);}
    else if(field==='center')point(value,gp);
    else if(spec.type==='number'&&(!finite(value)||field==='radius'&&value<=0))invalid(gp,'量测数值必须有限且半径须大于0','value/unit放在geometry内',o.type);
    else if(spec.type==='string'&&(typeof value!=='string'||field==='unit'&&!value))invalid(gp,'缺少文字或量测单位','text/unit放在geometry内',o.type);
   }
   if(o.instanceId!==undefined&&!identity(o.instanceId))invalid(op+'.instanceId','实例归属 instanceId 必须是非空字符串','多工件对象请填写独立 instanceId，勿依赖 left/middle/right 名称前缀',o.type);
   if(o.slot!==undefined){
    const sl=o.slot,allowed=new Set(['id','row','col','index']);
    if(!sl||typeof sl!=='object'||Array.isArray(sl)||!identity(sl.id)||Object.keys(sl).some(k=>!allowed.has(k)))invalid(op+'.slot','治具槽位 slot 必须为 {id, row?, col?, index?} 对象','使用如 {id:"R2C4", row:1, col:3, index:8}，避免未声明字段',o.type);
    for(const k of ['row','col','index'])if(sl[k]!==undefined&&(!Number.isInteger(sl[k])||sl[k]<0))invalid(`${op}.slot.${k}`,`槽位 ${k} 必须为非负整数`,'使用 0-based 整数索引',o.type);
   }
   if(o.instanceCondition!==undefined){
    const ic=o.instanceCondition,allowed=new Set(['evaluable','reason']);
    if(!ic||typeof ic!=='object'||Array.isArray(ic)||Object.keys(ic).some(k=>!allowed.has(k)))invalid(op+'.instanceCondition','实例条件 instanceCondition 必须为 {evaluable: boolean, reason?} 对象','用 instanceCondition 区分压边/重叠/粘连/离焦等不可评估项与产品 NG',o.type);
    if(typeof ic.evaluable!=='boolean')invalid(op+'.instanceCondition.evaluable','instanceCondition.evaluable 必须是布林值','明确标明该实例是否具备完整评估条件',o.type);
    if(ic.reason!==undefined&&!identity(ic.reason))invalid(op+'.instanceCondition.reason','instanceCondition.reason 必须是非空字符串','填写具体排除原因（如 CLIPPED_BORDER/OVERLAPPED/TOUCHING/OUT_OF_FOCUS）',o.type);
   }
   if(o.pose!==undefined){
    const ps=o.pose,allowed=new Set(['x','y','thetaDeg','unit']);
    if(!ps||typeof ps!=='object'||Array.isArray(ps)||Object.keys(ps).some(k=>!allowed.has(k)))invalid(op+'.pose','实例位姿 pose 必须为 {x, y, unit, thetaDeg?} 对象','仅在需要引导定位的任务中填写纯几何位姿',o.type);
    if(!finite(ps.x)||!finite(ps.y))invalid(op+'.pose','位姿 x/y 必须是有限数值','提供实算坐标 x/y',o.type);
    if(ps.thetaDeg!==undefined&&!finite(ps.thetaDeg))invalid(op+'.pose.thetaDeg','位姿角度 thetaDeg 必须是有限数值','使用角度制数值',o.type);
    if(!['px','mm'].includes(ps.unit))invalid(op+'.pose.unit','位姿单位 unit 仅支持 px 或 mm','标定有效后方可使用 mm',o.type);
   }
   return {...clone(o),runId:run.runId,stepId:layer.stepId,sourceId:layer.sourceId,locked:true};
  });ids.add(layer.id);normalized.push({...clone(layer),runId:run.runId,objects});
 }catch(error){recordError(error,layer);}
 return normalized;
}
function inStepScope(run,stepId,nodeId){if(!nodeId||nodeId==='run'||nodeId.endsWith('::run'))return true;const target=nodeId.includes('::')?nodeId.split('::').slice(1).join('::'):nodeId;let current=list(run.procedureTrace?.nodes).find(n=>n.instanceId===stepId||n.id===stepId);const seen=new Set();while(current&&!seen.has(current.instanceId)){if(current.instanceId===target||current.id===target)return true;seen.add(current.instanceId);current=list(run.procedureTrace?.nodes).find(n=>n.instanceId===current.parentInstanceId)}return stepId===target}
export function resolveCanvasLayers(project,boardId,item){const data=project.data||project,board=list(data.visualInquiry?.boards).find(b=>b.id===boardId),asset=list(data.visualInquiry?.assets).find(a=>a.id===item.assetId),explicitImageId=asset?.source?.imageId||asset?.source?.inputImageId;const runId=asset?.source?.runId||board?.programBinding?.runId,nodeId=board?.programBinding?.nodeId,baseRun=list(data.algorithmRuns).find(r=>r.runId===runId),imageId=explicitImageId||(baseRun?.sourceBinding?.images?.length===1?baseRun.sourceBinding.images[0].imageId:null);const explicit=list(board?.layerReferences).filter(ref=>ref.itemId===item.id);const records=[],diagnostics=[];
 for(const run of list(data.algorithmRuns)){const refs=explicit.filter(r=>r.runId===run.runId);if(run.runId!==runId&&!refs.length)continue;for(const layer of normalizeStructuredLayers(run,data,{isolateInvalid:true,diagnostics})){const own=run.runId===runId&&inStepScope(run,layer.stepId,nodeId);const ref=refs.find(r=>r.layerId===layer.id);if(!own&&!ref||ref?.visible===false)continue;if((layer.imageId!==imageId||asset?.source?.coordinateSpace==='algorithm-output-pixels')&&!ref?.transform)continue;records.push({...layer,referenceKind:ref?.kind||'display-only',displayTransform:ref?.transform||[1,0,0,1,0,0],displayReferenceId:ref?.id});}}
 const overrides=list(board?.layerOverrides);const resolved=records.flatMap(layer=>[layer,...overrides.filter(o=>o.runId===layer.runId&&o.layerId===layer.id).map(override=>({...layer,id:layer.id+'::override::'+override.id,humanOverride:true,objects:layer.objects.filter(o=>o.id===override.objectId).map(o=>({...o,geometry:clone(override.geometry),label:`人工覆写 v${override.version} · ${o.label||o.id}`,overrideId:override.id,overrideReason:override.reason,locked:true}))}))]);Object.defineProperty(resolved,'diagnostics',{value:diagnostics.map(d=>({...d,itemId:item.id})),enumerable:false});return resolved;
}
export const structuredLayerMethods={
 getCanvasStructuredContext(boardId,{itemIds,runId}={}){const board=list(this.data.visualInquiry?.boards).find(b=>b.id===boardId);if(!board)fail('画板不存在');const layers=[],diagnostics=[];for(const item of board.items.filter(i=>!itemIds||itemIds.includes(i.id))){const resolved=resolveCanvasLayers(this,boardId,item);diagnostics.push(...(resolved.diagnostics||[]).filter(d=>!runId||d.runId===runId));for(const layer of resolved)if(!runId||layer.runId===runId)layers.push({...layer,itemId:item.id});}return {boardId,layers,diagnostics,references:clone(board.layerReferences||[]),overrides:clone(board.layerOverrides||[])}} ,
 getStructuredLayers(runId){const run=list(this.data.algorithmRuns).find(r=>r.runId===runId);if(!run)fail('找不到图层的真实实算');return normalizeStructuredLayers(run,this)},
 referenceCanvasLayer(boardId,{itemId,runId,layerId,kind='display-only',transform}){if(kind!=='display-only')fail('计算依赖须通过方案输入绑定，不能由视觉引用假造');const board=list(this.data.visualInquiry?.boards).find(b=>b.id===boardId),item=board?.items.find(i=>i.id===itemId);if(!item)fail('图层目标画板对象不存在');const layer=this.getStructuredLayers(runId).find(l=>l.id===layerId);if(!layer)fail('原实算图层不存在');const asset=this.data.visualInquiry.assets.find(a=>a.id===item.assetId),baseRun=list(this.data.algorithmRuns).find(r=>r.runId===asset?.source?.runId),target=asset?.source?.imageId||asset?.source?.inputImageId||(baseRun?.sourceBinding?.images?.length===1?baseRun.sourceBinding.images[0].imageId:null);if((target!==layer.imageId||asset?.source?.coordinateSpace==='algorithm-output-pixels')&&!transform)fail('跨图显示必须提供明确坐标变换');if(transform&&(!Array.isArray(transform)||transform.length!==6||!transform.every(finite)||Math.abs(transform[0]*transform[3]-transform[1]*transform[2])<1e-12))fail('图层变换必须是affine6');const ref={id:crypto.randomUUID(),itemId,runId,layerId,kind,visible:true,...(transform?{transform:clone(transform)}:{})};this.mutate('canvas_layer_referenced',()=>{(board.layerReferences??=[]).push(ref);board.revision++},{boardId,runId,layerId});return clone(ref)},
 setCanvasLayerVisibility(boardId,referenceId,visible){if(typeof visible!=='boolean')fail('可见性必须是布林值');const board=list(this.data.visualInquiry?.boards).find(b=>b.id===boardId),ref=board?.layerReferences?.find(r=>r.id===referenceId);if(!ref)fail('显示图层引用不存在');this.mutate('canvas_layer_visibility',()=>{ref.visible=visible;board.revision++},{boardId,referenceId});return clone(ref)},
 overrideCanvasLayerObject(boardId,{runId,layerId,objectId,geometry,reason}){const board=list(this.data.visualInquiry?.boards).find(b=>b.id===boardId),layer=this.getStructuredLayers(runId).find(l=>l.id===layerId),object=layer?.objects.find(o=>o.id===objectId);if(!board||!object||typeof reason!=='string'||!reason.trim())fail('人工覆写需原对象及明确原因');const checked=normalizeStructuredLayers({runId,structuredLayers:[{...layer,objects:[{...object,geometry}]}]},this)[0].objects[0],override={id:crypto.randomUUID(),runId,layerId,objectId,geometry:checked.geometry,reason,author:'human',at:new Date().toISOString(),version:1+list(board.layerOverrides).filter(o=>o.runId===runId&&o.layerId===layerId&&o.objectId===objectId).length};this.mutate('canvas_layer_human_override',()=>{(board.layerOverrides??=[]).push(override);board.revision++},{boardId,runId,layerId,objectId});return clone(override)}
};

export function prepareStructuredLayerViews(data){for(const board of list(data.visualInquiry?.boards)){if(board.layerReferences!==undefined){if(!Array.isArray(board.layerReferences)||board.layerReferences.length>512)fail('画板图层引用清单无效');const ids=new Set();for(const ref of board.layerReferences){if(!identity(ref.id)||ids.has(ref.id)||ref.kind!=='display-only'||typeof ref.visible!=='boolean'||!board.items.some(i=>i.id===ref.itemId))fail('画板图层引用缺少来源或显示用途');ids.add(ref.id);const run=list(data.algorithmRuns).find(r=>r.runId===ref.runId),layer=run&&normalizeStructuredLayers(run,data,{isolateInvalid:true}).find(l=>l.id===ref.layerId);if(!layer){if(run?.structuredLayers?.some?.(item=>item.id===ref.layerId))continue;fail('画板图层引用找不到真实实算产物');}if(ref.transform&&(!Array.isArray(ref.transform)||ref.transform.length!==6||!ref.transform.every(finite)||Math.abs(ref.transform[0]*ref.transform[3]-ref.transform[1]*ref.transform[2])<1e-12))fail('画板图层引用的坐标变换无效');}}if(board.layerOverrides!==undefined){if(!Array.isArray(board.layerOverrides)||board.layerOverrides.length>1000)fail('人工覆写历史清单无效');for(const o of board.layerOverrides){const run=list(data.algorithmRuns).find(r=>r.runId===o.runId),layer=run&&normalizeStructuredLayers(run,data,{isolateInvalid:true}).find(l=>l.id===o.layerId),object=layer?.objects.find(x=>x.id===o.objectId);if(!layer&&run?.structuredLayers?.some?.(item=>item.id===o.layerId))continue;if(!object||o.author!=='human'||typeof o.reason!=='string'||!o.reason.trim()||!Number.isFinite(Date.parse(o.at))||!Number.isInteger(o.version)||o.version<1)fail('人工覆写需真实原对象、人类来源及版本');normalizeStructuredLayers({...run,structuredLayers:[{...layer,objects:[{...object,geometry:o.geometry}]}]},data)}}}return data}
