// Relations between visual annotations, in original asset pixels.
// These computations do not inspect image pixels and are not CV measurements.
const fail=message=>{throw Error(message)};
const point=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)?{x:p.x,y:p.y}:fail('标记坐标不完整，无法计算距离');
const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

export function annotationKey(itemId,annotationId){
 if(typeof itemId!=='string'||!itemId||typeof annotationId!=='string'||!annotationId)fail('请提供图像与标记识别');
 return JSON.stringify([itemId,annotationId]);
}

/** Returns selected records in selection order; rejects stale references. */
export function selectedAnnotations(board,keys){
 if(!board||!Array.isArray(board.items))fail('画板不存在');
 return [...(keys||[])].map(key=>{
  let ids;try{ids=JSON.parse(key)}catch{fail('标记引用格式不正确')}
  if(!Array.isArray(ids)||ids.length!==2||ids.some(id=>typeof id!=='string'))fail('标记引用格式不正确');
  const [itemId,annotationId]=ids,item=board.items.find(i=>i.id===itemId),annotation=item?.annotations?.find(a=>a.id===annotationId);
  if(!item||!annotation)fail('选取的标记已移除，请重新选取');
  return {key:annotationKey(itemId,annotationId),itemId,annotationId,assetId:item.assetId,item,annotation};
 });
}

function geometry(annotation){
 const pts=annotation.points;
 if(!Array.isArray(pts)||!pts.length)fail('标记没有可量测的几何');
 if(['text','point'].includes(annotation.type))return {type:'point',point:point(pts[0])};
 if(!['line','arrow'].includes(annotation.type)||pts.length!==2)fail('目前请选取两条直线，或文字锚点与直线；轮廓距离尚未定义');
 const from=point(pts[0]),to=point(pts[1]);if(distance(from,to)<1e-9)fail('直线长度为零，请先调整标记');
 return {type:'line',from,to};
}
function center(g){return g.type==='point'?g.point:midpoint(g.from,g.to)}
function project(p,line){
 const dx=line.to.x-line.from.x,dy=line.to.y-line.from.y,t=((p.x-line.from.x)*dx+(p.y-line.from.y)*dy)/(dx*dx+dy*dy);
 return {x:line.from.x+t*dx,y:line.from.y+t*dy};
}
function assetFor(assets,id){return assets instanceof Map?assets.get(id):Array.isArray(assets)?assets.find(a=>a.id===id):assets?.[id]}

/**
 * auto: point-point, point-to-supporting-line, parallel supporting-line spacing.
 * center: anchor / line midpoint distance.
 * endpoints: closest pair of line endpoints / point anchors (not segment distance).
 * Parallel lines use a numerical angular tolerance of 1e-8, not a fitted CV tolerance.
 */
export function measureAnnotationDistance(board,assets,keys,{mode='auto'}={}){
 const refs=selectedAnnotations(board,keys);
 if(refs.length!==2||refs[0].key===refs[1].key)fail('请选取两个不同标记再建立距离');
 if(!['auto','center','endpoints'].includes(mode))fail('不支持的距离定义；请选垂距、中心距或最近端点距');
 const [a,b]=refs;
 if(!a.assetId||a.assetId!==b.assetId)fail('两个标记不在同一图像，尚无共同坐标，不能直接量测');
 const asset=assetFor(assets,a.assetId);if(!asset)fail('来源图像不存在，请重新引用');
 const ga=geometry(a.annotation),gb=geometry(b.annotation);
 let endpoints,definition,resolvedMode;
 if(mode==='center'){
  endpoints=[center(ga),center(gb)];definition='标记中心距（直线取中点，文字取锚点）';resolvedMode='center';
 }else if(mode==='endpoints'){
  const pa=ga.type==='point'?[ga.point]:[ga.from,ga.to],pb=gb.type==='point'?[gb.point]:[gb.from,gb.to];
  const pairs=pa.flatMap(p=>pb.map(q=>[p,q]));pairs.sort((x,y)=>distance(...x)-distance(...y));
  endpoints=pairs[0];definition='最近端点距（文字取锚点；不是线段最短距离）';resolvedMode='endpoints';
 }else if(ga.type==='point'&&gb.type==='point'){
  endpoints=[ga.point,gb.point];definition='文字／点标记锚点之间的距离';resolvedMode='point-point';
 }else if(ga.type==='point'||gb.type==='point'){
  const p=ga.type==='point'?ga.point:gb.point,l=ga.type==='line'?ga:gb;
  endpoints=ga.type==='point'?[p,project(p,l)]:[project(p,l),p];
  definition='锚点到直线的垂距（允许延长线）';resolvedMode='point-line';
 }else{
  const adx=ga.to.x-ga.from.x,ady=ga.to.y-ga.from.y,bdx=gb.to.x-gb.from.x,bdy=gb.to.y-gb.from.y;
  if(Math.abs(adx*bdy-ady*bdx)/(Math.hypot(adx,ady)*Math.hypot(bdx,bdy))>1e-8)fail('两条线不平行，没有唯一的垂直间距；请选中心距、最近端点距，或指定量测位置');
  const p=center(ga);endpoints=[p,project(p,gb)];definition='平行直线垂距（允许延长线）';resolvedMode='parallel-lines';
 }
 const value=distance(...endpoints);
 if(!Number.isFinite(value))fail('坐标超出可计算范围');
 return {
  kind:'annotation-distance',status:'ANNOTATION_ONLY',mode:resolvedMode,definition,unit:'px',value,
  endpoints:endpoints.map(point),points:endpoints.map(point),
  provenance:{kind:'hand-drawn',scope:'标记几何距离；未分析影像像素，不是影像实测或合格判定',
   boardId:board.id,boardRevision:board.revision,assetId:asset.id,
   coordinateSpace:asset.source?.coordinateSpace||'asset-pixels',source:asset.source?JSON.parse(JSON.stringify(asset.source)):null,
   annotations:refs.map(r=>({itemId:r.itemId,annotationId:r.annotationId,revision:r.annotation.revision,author:r.annotation.author}))}
 };
}
