import './pipeline-view.css';
import {iconButton,iconLabelButton} from './ui-icons.js';
import './workbench-icons.css';
import {OPERATOR_REGISTRY} from './pipeline-registry.js';
import {layoutOverlayLabels} from './pipeline-overlay-layout.js';
import {PipelineDecisionExplanationView} from './pipeline-decision-explanation-view.js';
import {buildPipelineDecisionEvidence,decisionSourceLabel} from './pipeline-decision-evidence.js';
import {fitPipelineViewport,observedPipelineBounds,fitPipelineLocator} from './pipeline-viewport.js';

const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n};
const finite=Number.isFinite;
const number=value=>finite(value)?new Intl.NumberFormat('zh-TW',{maximumFractionDigits:3}).format(value):'未取得';
const statusNames={OK:'已算出',PARTIAL:'部分完成',FAILED:'计算失败',SKIPPED:'未执行',PASS:'通过规格',FAIL:'不符规格',UNKNOWN:'无法判定',STALE:'结果已失效',NOT_RUN:'尚未试跑'};
const statusText=status=>statusNames[status]||status||'尚未试跑';
const colors=['#a4efc3','#84ccff','#f4c67f','#d2afff','#ffb8a3','#75ddd5'];
const method=op=>{const s=String(op||'').toLowerCase();if(/gray|grey/.test(s))return 'gray';if(/otsu|threshold|binary/.test(s))return 'otsu';if(/component|connect/.test(s))return 'components';if(/gear|tooth/.test(s))return 'gear';if(/ring|annul|concentric/.test(s))return 'ring';if(/hole/.test(s))return 'holes';if(/two.?boundary|boundary/.test(s))return 'two_boundary';if(/rule|classif|decision/.test(s))return 'rules';if(/source|image_input/.test(s))return 'source';return 'feature'};
const copy={
 source:{title:'原始影像',tool:'保留原始像素，让每一步都能回到同一张图核对。',parameters:'这一步使用本图原始解析度。',boundary:'裁切、缩放或换图后必须重新计算。'},
 gray:{title:'灰阶',tool:'将亮度作为分割的共同输入，排除颜色通道的差异。',parameters:'依影像亮度转换；本步不需要工程师先填公差。',boundary:'只靠亮度无法分开亮度相近的物体与背景。'},
 otsu:{title:'Otsu 分割',tool:'从本图亮度分布找分界，产生可核对的前景遮罩。',parameters:'先看遮罩是否保留工件，再调整前景方向或阈值偏移。',boundary:'阴影、反光、背景纹理或黏连可能改变分割结果。'},
 components:{title:'连通区',tool:'把相连的前景像素分组，分开工件、碎屑和背景。',parameters:'最小面积排除零碎区域；过高会删掉小特征。',boundary:'接触的物体会合并；被遮挡的轮廓可能分裂。'},
 gear:{title:'齿轮特征',tool:'沿轮廓建立径向曲线，以实际峰点核对齿数与齿距。',parameters:'峰点间距与平滑程度会影响相邻齿峰的分离。',boundary:'缺齿、遮挡、透视或中心估计偏差会使径向曲线失真。'},
 ring:{title:'圆环特征',tool:'分别拟合内外轮廓，直接核对支持点、两个中心与残差。',parameters:'用残差与有效支持点判断拟合品质，不能把近圆外观当成合格。',boundary:'透视、椭圆、遮挡或反光会影响圆拟合；px 尺寸不能代替实测 mm。'},
 holes:{title:'孔特征',tool:'核对封闭背景区、逐孔 ID 及与外部背景的连通状态。',parameters:'面积范围用于排除噪点；外连区不能当作封闭孔。',boundary:'孔与边界相通、孔间黏连、反光或遮挡时，孔数可能无法确定。'},
 two_boundary:{title:'两层边界',tool:'分开 lid 与 pkg 的四侧支持，建立 Rust 几何模型与 clearance 证据。',parameters:'尺寸先验、像素容差与半径试探只保留实际矩阵，不把单一候选当成稳定性证明。',boundary:'缺少独立 pkg 外露侧、遮挡或 gray8 支持不足时保留 UNKNOWN。'},
 rules:{title:'规格判定',tool:'只将本次有效量测与明确规格比较，产生可追溯的判定。',parameters:'缺少规格仍能看量测；补上规格后才可判断是否合格。',boundary:'单图试算不代表正式验证；需要独立图片与人工答案核对。'},
 feature:{title:'目标特征',tool:'由本图算子输出特征，并保留图像依据供核对。',parameters:'使用已记录的本次参数；修改后需重跑。',boundary:'只在已实际试算的图片与条件下有证据。'}
};
const parameterLabels={polarity:'前景方向',threshold:'固定阈值',thresholdOffset:'阈值偏移',offset:'阈值偏移',minArea:'最小面积',maxArea:'最大面积',minAreaRatio:'最小面积比例',maxAreaRatio:'最大面积比例',connectivity:'连通方式',smoothRadius:'平滑半径',smoothingRadius:'平滑半径',smoothingWindow:'平滑窗口',minPeakDistance:'最小齿峰距',minProminence:'最小峰值突出度',prominence:'峰值突出度',angularSamples:'角度取样数',sampleCount:'角度取样数',samples:'取样数',minHoleArea:'最小孔面积',maxHoleArea:'最大孔面积',maxResidual:'最大拟合残差',maxResidualPx:'最大拟合残差 (px)',maxRelativeResidual:'最大相对残差',minAngularCoverageDeg:'最小角度覆盖 (°)',maxFitResidual:'最大拟合残差',maxCenterOffset:'最大中心偏移',expectedTeeth:'目标齿数（规格）',expectedHoles:'目标孔数',maxParameterCountSpread:'参数比较允许齿数差',positionTolerancePx:'孔位置公差 (px)',componentId:'候选区域 ID',excludeBoundary:'排除接触边界对象',target:'目标特征',selection:'区域选择',method:'计算方法'};
const metricLabels={visibleTeeth:'可见齿数',missingTeeth:'推定缺齿数',excessTeeth:'多余齿数',closedHoleCount:'封闭孔数',missingHoleCount:'规格位置缺孔',openHoleCount:'外连孔数',matchedHoleCount:'匹配孔数',unmatchedClosedHoleCount:'未匹配封闭孔',eccentricityPx:'偏心距',pitchVariation:'齿距变异',radialToothHeight:'径向齿高',outerCircle:'外圆',innerCircle:'内圆',diameter:'直径',radius:'半径',rmsResidual:'拟合 RMS',relativeRmsResidual:'相对 RMS',maxAbsResidual:'最大残差',angularCoverageDeg:'角度覆盖',supportCount:'支持点数',toothCount:'齿数',teethCount:'齿数',peakCount:'峰点数',holeCount:'封闭孔数',count:'数量',outerRadius:'外半径',innerRadius:'内半径',outerDiameter:'外直径',innerDiameter:'内直径',concentricity:'同心度',centerOffset:'中心偏移',centerDistance:'中心距',rms:'拟合 RMS',outerRms:'外圆 RMS',innerRms:'内圆 RMS',residual:'拟合残差',residualRms:'残差 RMS',thickness:'环厚',meanThickness:'平均环厚',threshold:'实算阈值',foregroundPixels:'前景像素',componentCount:'连通区数',area:'面积',circularity:'圆度',angularPitchMean:'平均齿距角',angularPitchStd:'齿距角标准差',pitchStdDeg:'齿距角标准差',openCount:'外连区数',closedCount:'封闭孔数'};
const humanKey=key=>metricLabels[key]||parameterLabels[key]||key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' ');
const targetNames={gear:'齿轮',ring:'圆环',holes:'孔',two_boundary:'两层边界',feature:'其他目标特征'};
const reasonNames={SPEC_MISSING:'尚未设置规格，只显示量测',UNCALIBRATED:'缺少有效标定，不能作 mm 合格判定',MEASUREMENT_INVALID:'特征量测无效',FEATURE_UNAVAILABLE:'未取得有效特征',NO_RULES:'尚未设置规格，只显示量测'};
function flattenMetrics(value,prefix='',out=[]){
 if(!value||typeof value!=='object')return out;
 for(const [key,v]of Object.entries(value)){
  if(['evidence','artifacts','parameters','limitations','points','curves','contours','mask','runs','status','reason'].includes(key))continue;
  const name=prefix?`${prefix} · ${humanKey(key)}`:humanKey(key);
  if(finite(v))out.push({label:name,value:v,unit:/angle|pitch.*deg|deg/i.test(key)?'°':!/relative|ratio/i.test(key)&&/Px$|radius|diameter|thickness|rms|residual|center.*(offset|distance)|radialToothHeight/i.test(key)?'px':''});
  else if(v&&typeof v==='object'&&!Array.isArray(v)){
   if(finite(v.value))out.push({label:v.label||name,value:v.value,unit:v.unit||''});
   else if(!['center','outerCenter','innerCenter','workpieceCenter','holeCenter','bounds','boundingBox'].includes(key))flattenMetrics(v,name,out);
  }
 }
 return out;
}
function inputsOf(node){const value=node?.inputs;return Array.isArray(value)?value.map(v=>typeof v==='string'?v:v.nodeId||v.node||v.source).filter(Boolean):value&&typeof value==='object'?Object.values(value).map(v=>typeof v==='string'?v:v?.nodeId||v?.node||v?.source).filter(Boolean):[]}
function artifactsOf(result,node){const direct=node?.artifacts||[];if(direct.length)return direct;return (result?.artifacts||[]).filter(a=>a.nodeId===node?.id)}
function resultMatches(result,image,plan){
 if(!result||!image||!plan||result.status==='STALE')return false;
 if(result.pipelineId!==plan.id||result.pipelineRevision!==plan.revision)return false;
 if((result.image?.sourceSha256||result.image?.sha256)!==image.sha256)return false;
 if(result.image?.width!==image.width||result.image?.height!==image.height)return false;
 return true;
}
const planParameters=node=>node?.params||node?.parameters||{};
const definitionOf=node=>OPERATOR_REGISTRY[node?.op||node?.operator];
function parameterEntries(node,output,{all=false}={}){
 const schema=definitionOf(node)?.parameterSchema?.properties||{},configured=planParameters(node),computed=output?.parameters||{},keys=all?Object.keys(schema):Object.keys({...schema,...configured});
 return keys.filter(key=>schema[key]?.type!=='array'&&schema[key]?.type!=='object').map(key=>[key,configured[key]??computed[key]??schema[key]?.default,schema[key]||{}]);
}

/** A mounted, fixed-height workbench. All measurements and overlays come from pipelineResult. */
export class PipelineView{
 constructor(options={}){
  Object.assign(this,options);this.nodeId=null;this.mode='result';this.extent='image';this.visual='image';this.showDiagnostics=false;this.detailTab='tool';this.working=false;this.zoom=1;this.pan={x:0,y:0};this.rotation=0;this.cache=new Map();this.draft={target:null,task:'',specValue:''};this.invalidatedRun=null;this.job=0;
 }
 mount(container){if(this.container!==container){this.observer?.disconnect();this.container=container;this.observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>this.paint()):null;this.observer?.observe(container)}this.render();return this}
 refresh(){return this.render()}
 setWorking(value){this.working=!!value;return this.render()}
 destroy(){this.observer?.disconnect();this.dialog?.remove();this.dialog=null;this.evidenceViewer?.dialog.remove();this.evidenceViewer=null;this.evidenceDialog=null;this.container?.replaceChildren();this.container=null;this.cache.clear()}
 button(text,action,cls=''){const b=el('button',text,cls);b.type='button';b.onclick=()=>Promise.resolve().then(action).catch(error=>{this.onError?.(error.message||String(error))});return b}
 getModel(){
  const plan=this.project?.workflow?.pipelinePlan,image=this.project?.image,raw=image?.pipelineResult;
  let current=false;try{current=this.isResultCurrent?!!this.isResultCurrent(raw,image,plan):resultMatches(raw,image,plan)}catch{current=false}
  if(this.invalidatedRun&&this.invalidatedRun===(raw?.runId||raw))current=false;
  // Keep the last completed result available while a new calculation is in
  // flight.  `current` remains a freshness/contract flag, while
  // `displayResult` is deliberately allowed to point at the previous run so
  // canvases do not flash empty during continuous or batch execution.
  const displayResult=(current||this.working)&&raw?raw:null;
  const result=displayResult,nodes=plan?.nodes||[],selected=nodes.find(n=>n.id===this.nodeId)||nodes[0];
  const output=result?.nodes?.find(n=>n.id===selected?.id),op=selected?.operator||selected?.op;
  return {plan,image,raw,current,displayResult:!!displayResult,computing:this.working,result,nodes,selected,output,kind:method(op),status:raw&&!current?'STALE':raw?.status||'NOT_RUN'};
 }
 render(container,options={}){
  if(typeof options.working==='boolean')this.working=options.working;
  if(container&&container.nodeType===1&&this.container!==container)return this.mount(container);
  // A detached/hidden workbench still owns an open explanation dialog.
  // Revalidate it before returning so old run numbers cannot remain quotable.
  this.evidenceViewer?.refresh();
  if(!this.container)return this.getModel();
  const model=this.getModel();this.model=model;this.nodeId=model.selected?.id||null;
  if(model.result?.runId&&model.result.runId!==this.cachedRun){this.cache.clear();this.cachedRun=model.result.runId}
  const gearPlan=model.nodes.some(n=>n.op==='shape.gear');model.gearPlan=gearPlan;
  const binding=`${model.image?.id||''}:${model.plan?.id||''}:${gearPlan?'gear':'other'}`;if(binding!==this.binding){this.binding=binding;this.extent=gearPlan?'workpiece':'image';this.zoom=1;this.pan={x:0,y:0};this.rotation=0;this.cache.clear()}
  const root=el('section',undefined,'pipeline-workbench'+(gearPlan?' gear-workbench':''));root.setAttribute('aria-label','可执行算子方案');root.dataset.state=model.status;
  this.renderHeader(root,model);
  if(!model.plan?.nodes?.length)this.renderEmpty(root,model);else if(gearPlan){this.renderWorkspace(root,model);this.renderFlow(root,model);this.renderExplanation(root,model)}else{this.renderFlow(root,model);this.renderWorkspace(root,model);this.renderExplanation(root,model)}
  this.container.replaceChildren(root);this.root=root;
  this.evidenceViewer?.refresh();
  const token=++this.job;requestAnimationFrame(()=>{if(token===this.job)this.paint()});
  return model;
 }
 renderHeader(root,m){
  const header=el('header',undefined,'pipeline-header'),title=el('div',undefined,'pipeline-heading');
  const goal=m.plan?.goal||m.plan?.task?.description||m.plan?.task?.goal||m.plan?.task?.title||(typeof m.plan?.task==='string'?`${targetNames[m.plan.task]||m.plan.task}试算方案`:'从检测目标开始'),heading=el('h2',m.gearPlan?'齿轮检测':goal);heading.title=goal;
  const backend=m.current?(m.result?.backend==='rust-native'?'Rust 原生后端':m.result?.backend==='js-worker'?'JS worker':'未知后端'):null;
  title.append(el('small',`${m.gearPlan?`${m.image?.name||'原始相机图'} · ${m.image?.width||'—'} × ${m.image?.height||'—'} px · 原图坐标`:'可执行方案 · 本机像素试算'}${backend?` · ${backend}`:''}`),heading);
  const states=el('div',undefined,'pipeline-states');
  for(const [label,state,cls]of [['方案',m.plan?'候选方案':'尚未建立','candidate'],['本图',this.working?'试算中':m.current?'试算结果':m.raw?'已失效':'尚未试跑',m.current?'trial':'pending'],['正式',this.validationText(m),'validation']]){const p=el('span',undefined,`pipeline-state ${cls}`);p.append(el('small',label),el('strong',state));states.append(p)}
  title.append(states);header.append(title);
  if(this.project?.workflow?.pipelineValidation){const batch=this.button('图片集试算',()=>this.openBatch(),'pipeline-subtle');batch.dataset.pipelineAction='batch-results';header.append(batch)}
  if(m.plan){const action=this.button(this.working?'正在试算…':m.current?'核对／批次试跑':'试跑目前图',()=>this.runPrimary(m),'primary pipeline-primary');action.disabled=this.working||!m.image;action.dataset.pipelineAction=m.current?'batch':'run';header.append(action)}
  root.append(header);
 }
 validationText(m){const v=this.project?.workflow?.pipelineValidation;if(!v)return '尚未验证';if((v.pipelineId||v.planId)&&(v.pipelineId||v.planId)!==m.plan?.id||(v.pipelineRevision??v.planRevision)!==m.plan?.revision||v.status==='STALE')return '旧版记录';if(v.scope==='TRIAL')return '仅批次试算';return ['PASSED','PASS'].includes(v.status)?'已验证':v.status==='FAILED'?'未通过':v.status==='UNKNOWN'?'验证未定':'已有记录'}
 async runPrimary(m){if(m.current){this.openReview(m);return}await this.perform(async()=>{await this.onRun?.({plan:m.plan});const feature=m.nodes.find(n=>['gear','ring','holes','feature'].includes(method(n.op||n.operator)));if(feature){this.nodeId=feature.id;if(feature.op==='shape.gear')this.mode='compare'}})}
 async perform(action){this.working=true;this.render();try{return await action()}finally{this.working=false;this.render()}}
 renderEmpty(root,m){
  const area=el('div',undefined,'pipeline-start intent-start');
  area.append(el('h3','在图上表达想确认的事情'),el('p','圈选对象、标记关系，再与 Agent 一起建立方案。'));
  const open=this.button('开启意图画板',()=>this.onOpenCanvas?.(),'primary');open.disabled=!m.image;area.append(open);root.append(area);
 }
 async create(){const target=this.draft.target;if(!target)throw Error('请先选择要量测的特征');const task=this.draft.task.trim()||`量测${targetNames[target]}特征并显示图像依据`,parameters={features:{}},rules=[];if(this.draft.specValue.trim()){const value=Number(this.draft.specValue);if(!finite(value)||value<0||target!=='ring'&&target!=='two_boundary'&&!Number.isInteger(value)||target==='gear'&&value<3)throw Error('请输入有效规格数字');if(target==='gear'){parameters.features.expectedTeeth=value;rules.push({measurement:'visibleTeeth',equals:value,unit:'count'})}else if(target==='ring')rules.push({measurement:'centerDistance',max:value,unit:'px'});else if(target==='holes')rules.push({measurement:'closedHoleCount',equals:value,unit:'count'});}await this.perform(()=>this.onCreate?.({target,task,parameters,rules}))}
 renderFlow(root,m){
  if(m.gearPlan){this.renderImageFlow(root,m);return}
  const flow=el('nav',undefined,'pipeline-flow');flow.setAttribute('aria-label','算子资料流程');
  m.nodes.forEach((node,index)=>{const output=m.result?.nodes?.find(n=>n.id===node.id),b=this.button('',()=>this.select(node.id),`pipeline-node${node.id===this.nodeId?' active':''}`);b.dataset.pipelineNode=node.id;b.setAttribute('aria-current',node.id===this.nodeId?'step':'false');const label=node.label||node.title||copy[method(node.operator||node.op)].title;b.append(el('span',index+1,'pipeline-node-number'),el('strong',label),el('small',m.current?statusText(output?.status):m.status==='STALE'?'待重跑':'待试跑'));b.title=`${label} · 输入：${inputsOf(node).join('、')||'原始影像'}`;flow.append(b)});root.append(flow);
 }
 renderImageFlow(root,m){
  const flow=el('nav',undefined,'pipeline-image-flow');flow.setAttribute('aria-label','处理图序列，点图或使用前一步与后一步');this.thumbnailCanvases=[];
  const stages=m.nodes.filter(n=>n.op!=='image.grayscale'&&!(n.op==='segment.otsu'&&m.result?.nodes?.find(t=>t.id===n.id)?.outputSummary?.executionMode==='pass-through'));
  const inputNode=m.nodes.find(n=>n.op==='image.grayscale');if(inputNode)stages.unshift({...inputNode,original:true});this.visibleImageStages=stages;
  const currentIndex=Math.max(0,stages.findIndex(n=>n.id===this.nodeId));
  const previous=iconButton(this.button(undefined,()=>this.select(stages[currentIndex-1].id),'pipeline-step-arrow'),'previous','前一步处理图'),next=iconButton(this.button(undefined,()=>this.select(stages[currentIndex+1].id),'pipeline-step-arrow'),'next','后一步处理图');previous.disabled=currentIndex===0;next.disabled=currentIndex===stages.length-1;flow.append(previous);
  for(const [index,node]of stages.entries()){
    const output=m.result?.nodes?.find(n=>n.id===node.id),b=this.button('',()=>this.select(node.id),`pipeline-stage-image${node.id===this.nodeId?' active':''}`),canvas=el('canvas'),name=node.original?'原图':node.op==='segment.otsu'?'前景分割':node.op==='regions.components'?'工件轮廓':node.op==='shape.gear'?'逐齿与中心':'规格核对';
    canvas.setAttribute('aria-label',name+'缩图');b.dataset.pipelineNode=node.id;b.setAttribute('aria-current',node.id===this.nodeId?'step':'false');
    const visual=el('div',undefined,'pipeline-stage-visual'),caption=el('div',undefined,'pipeline-stage-caption');visual.append(canvas);caption.append(el('strong',`${index+1} ${name}`),el('small',node.original?(m.result?.nodes?.find(t=>t.op==='segment.otsu')?.outputSummary?.executionMode==='pass-through'?'二值原图 · 跳过灰阶与阈值搜寻':'原图／输入格式记录'):m.current?statusText(output?.status):'待试跑'));caption.title=caption.textContent;b.append(visual,caption);flow.append(b);this.thumbnailCanvases.push({canvas,node,original:node.original});
  }
  flow.append(next);root.append(flow);
 }
 select(id){this.closeEvidence();this.nodeId=id;this.mode=this.project?.workflow?.pipelinePlan?.nodes?.some(n=>n.op==='shape.gear')?'compare':'result';this.visual='image';this.showDiagnostics=false;this.detailTab='tool';this.zoom=1;this.pan={x:0,y:0};this.rotation=0;this.render()}
 renderWorkspace(root,m){
  const main=el('div',undefined,'pipeline-main'),board=el('section',undefined,'pipeline-board'),isOriginal=m.gearPlan&&m.selected?.op==='image.grayscale';
  const toolbar=el('header',undefined,'pipeline-board-toolbar'),modes=el('div',undefined,'pipeline-image-modes'),visuals=el('div',undefined,'pipeline-visual-modes'),left=el('div',undefined,'pipeline-toolbar-left'),curves=this.nodeCurves(m);if(!curves.length)this.visual='image';
  for(const [id,label]of [['image','影像'],['curves','曲线']]){const b=this.button(label,()=>{this.visual=id;this.render()},id===this.visual?'active':'');b.dataset.pipelineVisual=id;b.setAttribute('aria-pressed',String(id===this.visual));b.disabled=id==='curves'&&!curves.length;visuals.append(b)}
  for(const [id,label]of [['input','输入'],['result','本图结果'],['compare','并排核对']]){const b=this.button(label,()=>{this.mode=id;this.render()},id===this.mode?'active':'');if(id==='compare')iconLabelButton(b,'compare',label);b.setAttribute('aria-pressed',String(id===this.mode));b.dataset.pipelineMode=id;modes.append(b)}
  const controls=el('div',undefined,'pipeline-canvas-controls');
  if(m.gearPlan)for(const [extent,label]of [['image','全图'],['workpiece','工件']]){const b=this.button(label,()=>{this.extent=extent;this.zoom=1;this.pan={x:0,y:0};this.rotation=0;this.render()},(isOriginal?'image':this.extent)===extent?'active':'');b.dataset.pipelineExtent=extent;b.disabled=extent==='workpiece'&&(isOriginal||!observedPipelineBounds(m.result));controls.append(b)}
  controls.append(iconButton(this.button(undefined,()=>this.changeZoom(.8)),'zoom-out','缩小'),iconButton(this.button(undefined,()=>{this.zoom=1;this.pan={x:0,y:0};this.rotation=0;this.paint()}),'fit','配适画面'),iconButton(this.button(undefined,()=>this.changeZoom(1.25)),'zoom-in','放大'));modes.hidden=this.visual!=='image'||isOriginal;controls.hidden=this.visual!=='image';left.append(visuals,modes);const evidence=this.button(isOriginal?'输入检查记录':'选择依据',()=>this.openEvidence('evidence'),'pipeline-evidence-entry');evidence.dataset.pipelineAction='evidence';toolbar.append(left,evidence,controls);board.append(toolbar);
  const stage=el('div',undefined,`pipeline-panes${this.mode==='compare'&&!isOriginal?' compare':''}`);this.canvases=[];
  this.curveCanvas=null;if(this.visual==='image'){for(const type of isOriginal?['original']:this.mode==='compare'?['input','result']:[this.mode]){const pane=el('figure',undefined,'pipeline-pane'),caption=el('figcaption',isOriginal?`相机原图 · ${m.image?.width} × ${m.image?.height} px · 未改动原图`:type==='input'?(m.gearPlan?'前一步 · ':'')+this.inputCaption(m):`${m.gearPlan?'本步 · ':''}${copy[m.kind].title} · ${this.nodeStatus(m)}${m.kind==='gear'?' · M＝按齿距推定的位置，非实测':''}`),holder=el('div',undefined,'pipeline-canvas-holder'),canvas=el('canvas');canvas.setAttribute('aria-label',isOriginal?'完整相机原图':type==='input'?'前一步处理结果':'本步处理结果与特征叠图');canvas.tabIndex=0;holder.append(canvas);pane.append(caption,holder);stage.append(pane);this.bindCanvas(canvas);this.canvases.push({canvas,type})}board.append(stage)}
  else{const plot=el('figure',undefined,'pipeline-chart-stage');this.curveCanvas=el('canvas');this.curveCanvas.setAttribute('aria-label',curves.map(c=>c.label).join('、')||'本节点数据曲线');plot.append(this.curveCanvas);board.append(plot)}
  const navNodes=m.gearPlan?m.nodes.filter(n=>n.op!=='segment.otsu'||m.result?.nodes?.find(t=>t.id===n.id)?.outputSummary?.executionMode!=='pass-through'):m.nodes;
  const footer=el('footer',undefined,'pipeline-board-footer'),idx=navNodes.findIndex(n=>n.id===m.selected.id);const prev=iconButton(this.button(undefined,()=>this.select(navNodes[idx-1].id)),'previous','前一步处理图'),next=iconButton(this.button(undefined,()=>this.select(navNodes[idx+1].id)),'next','后一步处理图');prev.disabled=idx<=0;next.disabled=idx>=navNodes.length-1;footer.append(prev,el('span',`${idx+1} / ${navNodes.length} · ${m.image?.name||'尚无图片'}${m.gearPlan?' · 原图比例／原图坐标':''}`),next);board.append(footer);
  main.append(board,this.renderInspector(m));root.append(main);
 }
 inputCaption(m){const ids=inputsOf(m.selected);return ids.length?`输入：${ids.map(id=>{const n=m.nodes.find(n=>n.id===id||id.startsWith(n.id+'.'));return n?.label||n?.title||(n?copy[method(n.operator||n.op)].title:id)}).join('、')}`:'输入：原始影像'}
 measurementUncertain(m){return m.output?.featureStatus==='UNKNOWN'||m.kind==='rules'&&m.result?.nodes?.some(n=>n.featureStatus==='UNKNOWN');}
 nodeStatus(m){return this.working?'重新计算中':!m.current?(m.raw?'旧结果已隐藏':'尚未试跑'):this.measurementUncertain(m)?'诊断输出 · 无法确定':statusText(m.output?.status)}
 metrics(m){
  if(!m.current||m.output?.status!=='OK')return [];
  const summary=flattenMetrics(m.output.outputSummary),measurements=flattenMetrics(m.result?.measurements);
  const data=['gear','ring','holes','feature','rules'].includes(m.kind)?measurements:summary;
  const all=data.length?data:summary,priority={gear:['可见齿数','推定缺齿数','齿距变异','偏心距','径向齿高'],ring:['外直径','内直径','中心距','封闭孔数'],holes:['封闭孔数','规格位置缺孔','外连孔数','匹配孔数']}[m.kind]||[];
  const qualified=this.measurementUncertain(m)?all.map(item=>({...item,label:item.label+'（候选）'})):all;return qualified.filter((item,index)=>qualified.findIndex(x=>x.label===item.label)===index).sort((a,b)=>{const ai=priority.indexOf(a.label),bi=priority.indexOf(b.label);return (ai<0?999:ai)-(bi<0?999:bi)});
 }
 renderInspector(m){
  if(m.gearPlan&&m.selected?.op==='image.grayscale'){
   const side=el('aside',undefined,'pipeline-inspector'),raster=m.image&&this.project.pixels?.get(m.image.id),inspection=raster?.inputInspection||raster?.grayProvenance?.inputInspection;
   side.append(el('strong','原图输入'),el('span',`${m.image?.width||'—'} × ${m.image?.height||'—'} px`),el('span',inspection?.strictBinary?'只有 0 / 255 · 无需灰阶化与阈值搜寻':inspection?.achromatic?'原图已是灰阶 · 跳过色彩转换':'含色彩像素 · 亮度格式准备'),el('small','格式检查不是齿轮识别的依据'));return side;
  }
  const side=el('aside',undefined,'pipeline-inspector'),heading=el('div',undefined,'pipeline-inspector-heading');heading.append(el('small',`方案 r${m.plan.revision||1}`),el('h3',m.selected.label||m.selected.title||copy[m.kind].title));side.append(heading);
  const state=el('div',undefined,`pipeline-node-state ${m.current&&m.output?.status==='OK'&&!this.measurementUncertain(m)?'computed':'pending'}`);state.title=this.nodeMessage(m);state.append(el('strong',this.nodeStatus(m)));if(this.working&&m.displayResult)state.append(el('small','计算中；保留上一轮输出。'));if(this.measurementUncertain(m))state.append(el('small','诊断候选，不能用于验收。'));side.append(state);
  const metrics=this.metrics(m),grid=el('div',undefined,'pipeline-metrics');
  const limit=m.kind==='rules'?2:4;metrics.slice(0,limit).forEach(metric=>grid.append(this.metricCard(metric)));if(!metrics.length){const placeholder=el('div',undefined,'pipeline-metric-empty');placeholder.append(el('strong','—'),el('small',m.kind==='rules'?'等待本次有效量测':'试跑后显示实算数字'));grid.append(placeholder)}side.append(grid);
  if(metrics.length>limit)side.append(this.button(`全部 ${metrics.length} 项量测`,()=>this.openDetails('metrics'),'pipeline-subtle'));
  if(m.kind==='rules'&&m.current){const result=m.result.classification||{status:'UNKNOWN'},decision=el('div',undefined,`pipeline-decision ${result.status}`);decision.append(el('strong',statusText(result.status)),el('small',reasonNames[result.reason]||result.message||result.reason||'请核对明确规格与量测依据'));side.append(decision)}
  const actions=el('div',undefined,'pipeline-inspector-actions');actions.append(iconLabelButton(this.button(m.kind==='rules'?'规格／公差…':'参数…',()=>this.openDetails('parameters'),'pipeline-subtle'),'settings'));if(m.current)actions.append(iconLabelButton(this.button('重新试跑',()=>this.perform(()=>this.onRun?.({plan:m.plan})),'pipeline-subtle'),'rerun'));side.append(actions);return side;
 }
 nodeMessage(m){if(this.working)return m.displayResult?'计算中；保留上一轮输出。':'正在计算，尚无上一轮输出。';if(!m.current)return m.raw?'参数、图片或方案已变更，请重新试跑。':'先试跑，查看本节点的图与数字。';if(m.output?.status==='FAILED')return m.output.error?.message||m.output.error||'本节点失败，后续不能沿用旧量测。';if(m.output?.status==='SKIPPED')return '上游输出无效，本节点尚未执行。';if(this.measurementUncertain(m))return '以下为本次诊断候选，不能当作有效验收量测。';return m.output?.durationMs!=null?`本次实算 ${number(m.output.durationMs)} ms`:'本图与目前方案一致。'}
 metricCard(metric){const card=el('div',undefined,'pipeline-metric');card.append(el('small',metric.label),el('strong',`${number(metric.value)}${metric.unit?' '+metric.unit:''}`));return card}
 parameterControl(m,key,value,schema={}){
  const label=el('label',humanKey(key));let input;const numeric=['integer','number'].includes(schema.type)||typeof value==='number';
  if(schema.enum){input=el('select');const names={auto:'自动',dark:'深色工件',bright:'浅色工件',unique:'唯一候选',largest:'最大区域',component:'指定候选'};for(const v of schema.enum){const o=el('option',names[v]||v);o.value=v;input.append(o)}input.value=value??schema.default??schema.enum[0]}
  else if(schema.type==='boolean'||typeof value==='boolean'){input=el('select');for(const [v,text]of [['true','开启'],['false','关闭']]){const o=el('option',text);o.value=v;input.append(o)}input.value=String(value??false)}
  else{input=el('input');input.type=numeric?'number':'text';input.value=value??'';input.placeholder='自动';if(numeric){input.step=schema.type==='integer'?'1':'any';if(schema.minimum!==undefined)input.min=schema.minimum;if(schema.maximum!==undefined)input.max=schema.maximum}}
  input.setAttribute('aria-label',humanKey(key));input.dataset.pipelineParameter=key;input.disabled=this.working;
  input.onchange=()=>{const blank=input.tagName==='INPUT'&&!input.value.trim(),next=blank?undefined:numeric?Number(input.value):schema.type==='boolean'||typeof value==='boolean'?input.value==='true':input.value;if(!blank&&numeric&&(!finite(next)||!input.checkValidity())){input.value=value??'';this.onError?.('参数超出有效范围');return}this.updateParameter(m,key,next).catch(error=>this.onError?.(error.message))};label.append(input);return label;
 }
 async updateParameter(m,key,value){const parameters={...planParameters(m.selected)};if(value===undefined)delete parameters[key];else parameters[key]=value;this.invalidatedRun=m.raw?.runId||m.raw||null;this.dialog?.close();await this.onUpdate?.({type:'parameters',nodeId:m.selected.id,parameters});this.render()}
 paginate(body,items,{size=1,draw,empty='尚无资料',page=0}={}){
  const content=el('div',undefined,'pipeline-dialog-page'),pager=el('nav',undefined,'pipeline-dialog-pager');pager.setAttribute('aria-label','详情分页');body.append(content,pager);
  const paint=next=>{const total=Math.max(1,Math.ceil(items.length/size)),index=Math.max(0,Math.min(next,total-1));content.replaceChildren();pager.replaceChildren();body.dataset.page=String(index);body.dataset.pages=String(total);if(items.length)draw(content,items.slice(index*size,index*size+size),index);else content.append(el('p',empty));const prev=iconButton(this.button(undefined,()=>paint(index-1)),'previous','上一页'),forward=iconButton(this.button(undefined,()=>paint(index+1)),'next','下一页');prev.disabled=index===0;forward.disabled=index>=total-1;prev.dataset.pageAction='previous';forward.dataset.pageAction='next';pager.append(prev,el('span',`${index+1} / ${total}`),forward)};paint(page);return paint;
 }
 textPages(values,limit=170){return values.flatMap(value=>{const text=String(value||'');if(!text)return [];const pages=[];for(let i=0;i<text.length;i+=limit)pages.push(text.slice(i,i+limit));return pages})}
 renderRulesEditor(body,m){
  const rules=(planParameters(m.selected).rules||m.plan.rules||[]).map(rule=>({...rule})),form=el('form',undefined,'pipeline-rules-editor'),rows=el('div',undefined,'pipeline-rule-rows'),pager=el('nav',undefined,'pipeline-dialog-pager');let index=0;
  body.classList.add('pipeline-rules-body');pager.setAttribute('aria-label','规格条件分页');
  const measurements=m.result?.measurements||{},keys=new Set(['visibleTeeth','closedHoleCount','outerDiameter','innerDiameter','centerDistance','eccentricityPx','missingTeeth','openHoleCount']);
  const collect=(object,prefix='')=>{for(const [key,value]of Object.entries(object||{})){const name=prefix?`${prefix}.${key}`:key;if(finite(value))keys.add(name);else if(value&&typeof value==='object'&&!Array.isArray(value)&&!['center','workpieceCenter','holeCenter'].includes(key))collect(value,name)}};collect(measurements);
  const draw=()=>{rows.replaceChildren();pager.replaceChildren();index=Math.max(0,Math.min(index,rules.length-1));form.dataset.rulePage=String(index);form.dataset.ruleTotal=String(rules.length);const rule=rules[index];
   if(!rule)rows.append(el('p','尚未设置规格。可新增条件；留空规格只显示量测。'));
   else{
   const row=el('div',undefined,'pipeline-rule-row'),measurement=el('label','量测项目'),select=el('select');for(const key of new Set([...keys,rule.measurement].filter(Boolean))){const option=el('option',key.split('.').map(humanKey).join(' · '));option.value=key;select.append(option)}select.value=rule.measurement||[...keys][0];select.dataset.ruleField='measurement';measurement.append(select);row.append(measurement);
   select.onchange=()=>rule.measurement=select.value;
   for(const [key,label]of [['min','下限'],['max','上限'],['equals','等于']]){const field=el('label',label),input=el('input');input.type=key==='equals'?'text':'number';if(input.type==='number')input.step='any';input.value=rule[key]??'';input.placeholder='不限制';input.dataset.ruleField=key;input.oninput=()=>{const value=input.value.trim();if(!value)delete rule[key];else rule[key]=key!=='equals'||/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value)?Number(value):value==='true'?true:value==='false'?false:value};field.append(input);row.append(field)}
   const unit=el('label','单位'),unitSelect=el('select');for(const value of new Set(['px','count','deg','mm','ratio',rule.unit].filter(Boolean))){const option=el('option',{px:'像素',count:'数量',deg:'角度',mm:'毫米',ratio:'比例'}[value]||value);option.value=value;unitSelect.append(option)}unitSelect.value=rule.unit||(/Teeth|Count/.test(select.value)?'count':'px');unitSelect.dataset.ruleField='unit';unitSelect.onchange=()=>rule.unit=unitSelect.value;unit.append(unitSelect);row.append(unit,this.button('移除此条件',()=>{rules.splice(index,1);draw()},'pipeline-subtle'));row.dataset.ruleId=rule.id||'';rows.append(row);
   }
   const prev=iconButton(this.button(undefined,()=>{index--;draw()}),'previous','上一条规格'),next=iconButton(this.button(undefined,()=>{index++;draw()}),'next','下一条规格');prev.disabled=index<=0;next.disabled=index>=rules.length-1;prev.dataset.rulePageAction='previous';next.dataset.rulePageAction='next';pager.append(prev,el('span',rules.length?`${index+1} / ${rules.length} 条`:'0 条'),next);
  };
  const actions=el('footer'),add=this.button('＋ 加入规格条件',()=>{rules.push({measurement:[...keys][0],unit:'count'});index=rules.length-1;draw()},'pipeline-subtle'),save=el('button','储存全部规格','primary');save.type='submit';actions.append(add,save);form.append(el('p','一次编辑一条；切换条件保留未储存的修改。'),rows,pager,actions);draw();
  form.onsubmit=event=>{event.preventDefault();for(const [ruleIndex,rule]of rules.entries()){if(!['min','max'].some(key=>finite(rule[key]))&&rule.equals===undefined){index=ruleIndex;draw();this.onError?.(`第 ${ruleIndex+1} 条需要下限、上限或等于值。`);return}if(finite(rule.min)&&finite(rule.max)&&rule.min>rule.max){index=ruleIndex;draw();this.onError?.('规格下限不能大于上限');return}}this.updateParameter(m,'rules',rules.map(rule=>({...rule}))).catch(error=>this.onError?.(error.message))};body.append(form);
 }
 renderExplanation(root,m){
  const detail=el('section',undefined,'pipeline-explanation'),tabs=el('nav');tabs.setAttribute('aria-label','本步依据与边界');
  for(const [id,label]of [['tool','为何用此工具'],['parameters','为何用这组参数'],['boundary','适用边界']]){const b=this.button(label,()=>this.openEvidence(id),this.detailTab===id?'active':'');b.setAttribute('aria-pressed',String(this.detailTab===id));tabs.append(b)}
  const saved=buildPipelineDecisionEvidence({plan:m.plan,node:m.selected,trace:m.output,result:m.raw,current:m.current}),content=el('div',undefined,'pipeline-explanation-copy');content.append(el('p',`${decisionSourceLabel(saved.toolChoice.setBy||saved.toolChoice.source)} · ${saved.parameterChoices.length} 项参数来源${m.current?' · 图像、比较与工程闸值已保存':' · 本图实算需试跑'}`));content.append(this.button('打开大图与选择依据',()=>this.openEvidence(this.detailTab),'pipeline-subtle'));detail.append(tabs,content);root.append(detail);
 }
 openEvidence(section='tool',options={}){if(!['evidence','tool','parameters','boundary'].includes(section))throw Error('不支持的选择依据分类');if(!this.getModel().selected)throw Error('请先建立方案');this.dialog?.close();if(!this.evidenceViewer)this.evidenceViewer=new PipelineDecisionExplanationView(this);this.evidenceDialog=this.evidenceViewer.dialog;return this.evidenceViewer.openFor(section,options)}
 closeEvidence(){this.evidenceViewer?.close();this.activeEvidenceSection=null;this.activeEvidenceParameter=null}
 evidenceSnapshot(){const viewer=this.evidenceViewer;if(viewer?.dialog.open&&!viewer.isBindingCurrent(viewer.report?.binding)){this.closeEvidence();return null}return viewer?.snapshot()||null}
 ask(m){const question=`请解释目前试算方案的「${m.selected.label||copy[m.kind].title}」：以本图输入与输出说明为何用此工具、参数与替代方案比较，以及适用边界。请区分已量测与尚未验证的结论。`;return this.onAsk?.({question,nodeId:m.selected.id})}
 openDetails(tab,parameterName){
  const m=this.getModel(),dialog=this.makeDialog(`${m.selected?.label||copy[m.kind].title} · ${tab==='metrics'?'全部量测':tab==='parameters'?'参数与比较':tab==='boundary'?'适用边界':'工具依据'}`),body=el('div',undefined,'pipeline-dialog-body');
  if(tab==='metrics')this.paginate(body,this.metrics(m),{size:6,draw:(page,metrics)=>{const grid=el('div',undefined,'pipeline-dialog-metrics');metrics.forEach(metric=>grid.append(this.metricCard(metric)));page.append(grid)}});
  else if(tab==='parameters'){
   if(m.kind==='rules')this.renderRulesEditor(body,m);
   else{const pages=parameterEntries(m.selected,m.output,{all:true}).map(entry=>({entry})),sources=m.output?.parameterSources||{};for(const text of this.textPages(Object.entries(sources).map(([key,value])=>`${humanKey(key)}：${typeof value==='string'?value:value?.reason||value?.source||'依本次方案设置'}`)))pages.push({text});if(!pages.length)pages.push({text:copy[m.kind].parameters});this.paginate(body,pages,{page:parameterName?Math.max(0,pages.findIndex(page=>page.entry?.[0]===parameterName)):0,draw:(page,[item])=>{page.append(el('p',copy[m.kind].parameters));if(item.entry){const [key,value,schema]=item.entry,fields=el('div',undefined,'pipeline-dialog-fields');fields.append(this.parameterControl(m,key,value,schema));page.append(fields)}else page.append(el('p',item.text));page.append(el('p','修改参数会使旧结果失效，请重新试跑核对。','pipeline-dialog-note'))}})}
  }else if(tab==='boundary'){const texts=this.textPages([copy[m.kind].boundary,...(m.result?.limitations||[]).map(limit=>typeof limit==='string'?limit:limit.message||limit.reason||''),'本图试算与正式验证分开记录。未提供公差时，保留量测并显示无法判定。']);this.paginate(body,texts,{draw:(page,[text])=>page.append(el('p',text))})}
  else{const metrics=m.current?flattenMetrics(m.output?.outputSummary):[],pages=[{intro:true}];for(let i=0;i<metrics.length;i+=6)pages.push({metrics:metrics.slice(i,i+6)});this.paginate(body,pages,{draw:(page,[item])=>{if(item.intro){page.append(el('p',copy[m.kind].tool),el('p',`${this.inputCaption(m)} → ${copy[m.kind].title} → ${this.nodeStatus(m)}`));page.append(this.button(this.showDiagnostics?'隐藏支持点与候选圆':'显示支持点与候选圆',()=>{this.showDiagnostics=!this.showDiagnostics;this.dialog.close();this.visual='image';this.render()},'pipeline-subtle'),this.button('请 Agent 解释本步',()=>this.ask(m),'pipeline-subtle'))}else{const grid=el('div',undefined,'pipeline-dialog-metrics');item.metrics.forEach(metric=>grid.append(this.metricCard(metric)));page.append(grid)}}})}
  dialog.append(body);this.showDialog(dialog);
 }
 makeDialog(title){this.dialog?.remove();const dialog=el('dialog',undefined,'pipeline-dialog'),header=el('header');header.append(el('h2',title),iconButton(this.button(undefined,()=>dialog.close(),'pipeline-dialog-close'),'close','关闭'));dialog.append(header);dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close()}});this.dialog=dialog;document.body.append(dialog);return dialog}
 showDialog(dialog){if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','')}
 openReview(m){
  const dialog=this.makeDialog('核对试算，再跑图片集'),body=el('div',undefined,'pipeline-dialog-body'),c=m.result?.classification||{status:'UNKNOWN'};
  const metrics=flattenMetrics(m.result?.measurements),pages=[{summary:`本图判定：${statusText(c.status)}。${reasonNames[c.reason]||c.message||c.reason||''}`}];for(let i=0;i<metrics.length;i+=6)pages.push({metrics:metrics.slice(i,i+6)});this.paginate(body,pages,{draw:(page,[item])=>{if(item.summary)page.append(el('p',item.summary),el('p','请核对轮廓、特征点与数字。批次试跑只建立试算证据，正式验证仍需人工答案。','pipeline-dialog-note'));else{const grid=el('div',undefined,'pipeline-dialog-metrics');item.metrics.forEach(metric=>grid.append(this.metricCard(metric)));page.append(grid)}}});
  const actions=el('footer');actions.append(this.button('回到图上核对',()=>dialog.close()),this.button('批次试跑',async()=>{dialog.close();await this.perform(()=>this.onBatch?.({plan:m.plan}))},'primary'));dialog.append(body,actions);this.showDialog(dialog);
 }
 openBatch(page=0){
  const validation=this.project?.workflow?.pipelineValidation,plan=this.project?.workflow?.pipelinePlan,dialog=this.makeDialog('图片集试算 · 尚非正式验证'),body=el('div',undefined,'pipeline-dialog-body');
  if(!validation){body.append(el('p','尚无图片集试算记录。'));dialog.append(body);this.showDialog(dialog);return}
   const stale=validation.status==='STALE'||(validation.pipelineRevision??validation.planRevision)!==plan?.revision||(validation.pipelineId||validation.planId)&&(validation.pipelineId||validation.planId)!==plan?.id;
  const content=el('div',undefined,'pipeline-dialog-page');body.append(content);content.append(el('p',stale?'方案已改变，旧图片集试算不可作为本次证据。':`${validation.processed??0} / ${validation.total??0} 张已试算 · ${validation.labeled??0} 张有人工答案 · ${validation.unknown??0} 张无法判定`,'pipeline-dialog-note'));
  const rows=stale?[]:validation.rows||[],table=el('table',undefined,'pipeline-batch-table'),thead=el('thead'),tr=el('tr');for(const name of ['图片','量测','试算判定','人工答案','核对'])tr.append(el('th',name));thead.append(tr);table.append(thead);const tbody=el('tbody');
  const pages=Math.max(1,Math.ceil(rows.length/4)),index=Math.max(0,Math.min(page,pages-1));body.dataset.page=String(index);body.dataset.pages=String(pages);
  for(const row of rows.slice(index*4,index*4+4)){const line=el('tr'),image=el('td'),link=this.button(row.imageName||'图片',()=>{dialog.close();if(this.onSelectImage)this.onSelectImage(row.imageId);else this.project.selectImage?.(row.imageId);this.render()},'pipeline-subtle');image.append(link);line.append(image,el('td',row.measured?'有量测':'未取得'),el('td',{OK:'通过规格',NG:'不符规格',UNKNOWN:'无法判定'}[row.actual]||'未试跑'),el('td',row.expected||'未标注'),el('td',row.match===true?'一致':row.match===false?'不一致':'待核对'));tbody.append(line)}table.append(tbody);content.append(table,el('p','没有人工答案时不显示准确率。这些为批次试算，尚非正式验证。'));
  const pager=el('nav',undefined,'pipeline-dialog-pager'),prev=iconButton(this.button(undefined,()=>this.openBatch(index-1)),'previous','上一页'),next=iconButton(this.button(undefined,()=>this.openBatch(index+1)),'next','下一页');prev.disabled=index===0;next.disabled=index===pages-1;prev.dataset.pageAction='previous';next.dataset.pageAction='next';pager.append(prev,el('span',`${index+1} / ${pages}`),next);body.append(pager);dialog.append(body);this.showDialog(dialog);
 }
 nodeArtifacts(m,node=m.output){
  if(!m.displayResult||node?.status!=='OK')return [];
  const artifacts=[...artifactsOf(m.result,node)],evidence=artifacts.find(a=>a.type==='evidence')?.data||{},kind=method(node.op),extraPoints=[],extraContours=[],circles=[];
  const addCircle=(circle,id)=>{if(!circle?.center||!finite(circle.radius))return;circles.push({...circle,id,role:id});for(const point of circle.supportPoints||[])extraPoints.push({...point,role:'support'})};
  if(evidence.outerContour?.length&&!artifacts.some(a=>a.type==='contours'))extraContours.push({id:'outer',role:'outer',points:evidence.outerContour});
  if(kind==='gear'){
   if(!artifacts.some(a=>a.type==='curves')&&evidence.radialCurve?.length)artifacts.push({type:'curves',curves:[{id:'radial',label:'实际轮廓径向曲线',xLabel:'角度 (rad)',yLabel:'半径 (px)',points:evidence.radialCurve.filter(p=>finite(p.angleRad)&&finite(p.smoothedRadiusPx??p.radiusPx)).map(p=>({x:p.angleRad,y:p.smoothedRadiusPx??p.radiusPx}))}]});
   if(!artifacts.some(a=>a.type==='points'))for(const [index,peak]of (evidence.peaks||[]).entries())if(peak.point)extraPoints.push({...peak.point,id:index+1,label:`齿 ${index+1}`,role:'peak'});
   addCircle(evidence.centerFit,'轮廓中心');addCircle(evidence.tipCircleFit,'齿顶圆');
   const measured=m.result?.measurements,uncertain=node.featureStatus==='UNKNOWN'||node.outputSummary?.featureStatus==='UNKNOWN';if(measured?.workpieceCenter)extraPoints.push({...measured.workpieceCenter,label:uncertain?'候选齿形中心':'采用的齿形中心',role:'selected-center'});if(measured?.holeCenter)extraPoints.push({...measured.holeCenter,label:uncertain?'候选孔中心':'孔中心',role:'hole-center'});
   const center=m.result?.measurements?.workpieceCenter||evidence.tipCircleFit?.center||evidence.centerFit?.center,radius=evidence.tipCircleFit?.radius??evidence.centerFit?.radius;if(center&&finite(radius)&&evidence.missingSectors?.length)artifacts.push({type:'sectors',center,radius,sectors:evidence.missingSectors});
  }
  if(kind==='ring'){addCircle(m.result?.measurements?.outerCircle,'外圆');addCircle(m.result?.measurements?.innerCircle,'内圆')}
  if(kind==='holes'){
   const upstream=m.result?.nodes?.find(n=>method(n.op)==='components'&&n.status==='OK');if(!artifacts.some(a=>a.type==='mask'))artifacts.push(...artifactsOf(m.result,upstream).filter(a=>a.type==='mask'));
   for(const hole of evidence.holes||[]){if(hole.boundary?.length)extraContours.push({id:hole.id,label:hole.id,role:'hole',points:hole.boundary});if(hole.center)extraPoints.push({...hole.center,label:hole.id,role:'hole'})}
   for(const comparison of evidence.expectedPositionComparisons||[])if(comparison.expected)extraPoints.push({...comparison.expected,label:`${comparison.expectedId}: ${{CLOSED:'封闭',MISSING:'缺孔',OPEN_TO_EXTERIOR:'外连',UNKNOWN:'未定'}[comparison.status]||comparison.status}`,role:comparison.status});
  }
  if(circles.length){if(!artifacts.some(a=>a.type==='circles'))artifacts.push({type:'circles',circles});const curves=circles.filter(c=>c.residuals?.length).map(c=>({id:c.id,label:`${c.id}残差`,xLabel:'支持点序号',yLabel:'残差 (px)',points:c.residuals.filter(p=>finite(p.radialResidual)).map((p,index)=>({x:index,y:p.radialResidual}))}));if(curves.length&&kind==='ring'&&!artifacts.some(a=>a.type==='curves'))artifacts.push({type:'curves',curves})}
  if(extraPoints.length)artifacts.push({type:'points',points:extraPoints});if(extraContours.length)artifacts.push({type:'contours',contours:extraContours});return artifacts.map(artifact=>artifact.type==='circles'?{...artifact,circles:artifact.circles.map(circle=>({...circle,selected:kind==='ring'&&node.featureStatus!=='UNKNOWN'&&['outerCircle','innerCircle','外圆','内圆'].includes(circle.role),displayLabel:/outerCircle|外圆/.test(circle.role)?'外圆中心':/innerCircle|内圆/.test(circle.role)?'内圆中心':undefined}))}:artifact);
 }
 nodeCurves(m){return this.nodeArtifacts(m).flatMap(a=>a.type==='curves'?a.curves||[]:a.type==='histogram'?[{id:'histogram',label:'本图亮度分布',points:(a.values||[]).map((y,x)=>({x,y})),xLabel:'灰阶值',yLabel:'像素数',threshold:a.threshold}]:[])}
 rotate(delta){this.rotation=((this.rotation+(Number(delta)||0))%360+360)%360;this.paint()}
 toggleMaximize(){const area=this.root?.querySelector('.pipeline-board')||this.container;area?.classList.toggle('is-maximized');this.root?.querySelector('.pipeline-maximize')?.replaceChildren(document.createTextNode(area?.classList.contains('is-maximized')?'恢复大小':'最大化'));requestAnimationFrame(()=>this.paint())}
 changeZoom(factor){this.zoom=Math.max(1,Math.min(20,this.zoom*factor));if(this.zoom===1)this.pan={x:0,y:0};this.paint()}
 bindCanvas(canvas){
  canvas.addEventListener('wheel',e=>{e.preventDefault();this.changeZoom(e.deltaY<0?1.15:1/1.15)},{passive:false});
  canvas.ondblclick=()=>{this.zoom=1;this.pan={x:0,y:0};this.rotation=0;this.paint()};let drag;
  canvas.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,pan:{...this.pan}};canvas.setPointerCapture?.(e.pointerId)};
  canvas.onpointermove=e=>{if(!drag)return;this.pan={x:drag.pan.x+e.clientX-drag.x,y:drag.pan.y+e.clientY-drag.y};this.paint()};canvas.onpointerup=canvas.onpointercancel=()=>drag=null;
  canvas.onkeydown=e=>{if(e.key==='+'||e.key==='=')this.changeZoom(1.2);else if(e.key==='-')this.changeZoom(1/1.2);else if(e.key==='0'){this.zoom=1;this.pan={x:0,y:0};this.rotation=0;this.paint()}else return;e.preventDefault()};
 }
 canvasContext(canvas){const rect=canvas.getBoundingClientRect(),width=rect.width||640,height=rect.height||360,dpr=window.devicePixelRatio||1;canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);const ctx=canvas.getContext('2d');if(!ctx)return null;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#0c151b';ctx.fillRect(0,0,width,height);return {ctx,width,height}}
 paint(){if(!this.container||!this.model?.plan)return;for(const item of this.canvases||[])this.paintPane(item.canvas,item.type,this.model);if(this.curveCanvas)this.paintCurves(this.curveCanvas,this.nodeCurves(this.model));for(const item of this.thumbnailCanvases||[]){const node=item.node,output=this.model.result?.nodes?.find(n=>n.id===node.id);this.paintPane(item.canvas,item.original?'original':'result',{...this.model,selected:node,output,kind:method(node.op)},{thumbnail:true})}}
 paintPane(canvas,type,m,{thumbnail=false}={}){
  const surface=this.canvasContext(canvas);if(!surface)return;const {ctx,width,height}=surface,raster=m.image&&this.project.pixels?.get(m.image.id);
  if(!raster){this.drawNotice(ctx,width,height,'尚无可用的原始影像');return}
  const isOutput=type==='result';let artifacts=[],kind=m.kind;
  if(isOutput){if(!m.displayResult||m.output?.status!=='OK'){this.drawNotice(ctx,width,height,this.working?'正在依目前参数重新计算':m.raw&&!m.current?'旧结果已隐藏 · 请重新试跑':m.current?'本节点未取得有效输出':'尚未试跑 · 请执行目前图');return}artifacts=this.nodeArtifacts(m)}
  else if(type==='original')kind='source';
  else{const inputIds=inputsOf(m.selected),previous=m.result?.nodes?.find(n=>inputIds.some(id=>id===n.id||id.startsWith(n.id+'.')));if(previous?.status==='OK'){artifacts=this.nodeArtifacts(m,previous);const node=m.nodes.find(n=>n.id===previous.id);kind=method(node?.operator||node?.op)}else kind='source'}
  const transform=fitPipelineViewport({width,height,imageWidth:raster.width,imageHeight:raster.height,bounds:observedPipelineBounds(m.result),extent:thumbnail||type==='original'||!m.gearPlan?'image':this.extent,zoom:thumbnail?1:this.zoom,pan:thumbnail?{x:0,y:0}:this.pan,padding:thumbnail?3:18}),{scale,x,y}=transform;
  const locator=!thumbnail&&transform.extent==='workpiece'?fitPipelineLocator({width,height,imageWidth:raster.width,imageHeight:raster.height,transform,bounds:observedPipelineBounds(m.result)}):null;
  ctx.save();ctx.translate(width/2,height/2);ctx.rotate(this.rotation*Math.PI/180);ctx.translate(-width/2,-height/2);ctx.translate(x,y);ctx.scale(scale,scale);ctx.imageSmoothingEnabled=false;
  const background=kind==='gray'?this.grayImage(raster):raster.image;
  if(background)ctx.drawImage(background,0,0,raster.width,raster.height);else if(raster.gray)ctx.drawImage(this.grayImage(raster),0,0);
  for(const artifact of artifacts)if(artifact.type==='mask'){const mask=this.maskImage(artifact);if(mask){ctx.save();ctx.globalAlpha=['otsu','components'].includes(kind)?.8:.35;ctx.drawImage(mask,0,0,raster.width,raster.height);ctx.restore()}}
  if(!thumbnail)this.drawOverlays(ctx,artifacts,scale,{width,height,originX:x,originY:y,reserved:locator?[locator.box]:[]});ctx.restore();
  if(locator)this.drawImageLocator(ctx,raster,transform,width,height,locator);
  if(isOutput&&this.working)this.drawCornerNotice(ctx,width,'计算中 · 保留上一轮输出');
  else if(isOutput&&!artifacts.length&&!['gray','source','rules'].includes(kind))this.drawCornerNotice(ctx,width,'本节点未保存可视化证据');
 }
 drawImageLocator(ctx,raster,transform,width,height,locator){
  const {x,y,width:w,height:h}=locator,s=w/raster.width;ctx.save();ctx.imageSmoothingEnabled=false;ctx.globalAlpha=.88;ctx.fillStyle='#0c151b';ctx.fillRect(locator.box.x,locator.box.y,locator.box.width,locator.box.height);if(raster.image)ctx.drawImage(raster.image,x,y,w,h);const vx=Math.max(0,-transform.x/transform.scale),vy=Math.max(0,-transform.y/transform.scale),right=Math.min(raster.width,(width-transform.x)/transform.scale),bottom=Math.min(raster.height,(height-transform.y)/transform.scale);ctx.strokeStyle='#a4efc3';ctx.lineWidth=1;ctx.strokeRect(x+vx*s,y+vy*s,Math.max(0,right-vx)*s,Math.max(0,bottom-vy)*s);ctx.fillStyle='#c6ddd8';ctx.font='9px -apple-system, sans-serif';ctx.fillText(`原图 ${raster.width} × ${raster.height}`,x,y+h+13,w);ctx.restore();
 }
 drawNotice(ctx,width,height,text){ctx.fillStyle='#a9c1cc';ctx.font='13px -apple-system, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,width/2,height/2,Math.max(100,width-36));ctx.textAlign='left'}
 drawCornerNotice(ctx,width,text){ctx.fillStyle='#13232dee';ctx.fillRect(10,10,Math.min(width-20,260),26);ctx.font='10px -apple-system, sans-serif';ctx.fillStyle='#efd4a1';ctx.fillText(text,18,27)}
 grayImage(raster){const key=`gray:${mKey(this.model?.image)}:${raster.width}x${raster.height}`;if(this.cache.has(key))return this.cache.get(key);const canvas=el('canvas');canvas.width=raster.width;canvas.height=raster.height;const ctx=canvas.getContext('2d');if(!ctx)return null;const data=ctx.createImageData(canvas.width,canvas.height);for(let i=0;i<raster.gray.length;i++){const v=Math.max(0,Math.min(255,raster.gray[i]));data.data[i*4]=v;data.data[i*4+1]=v;data.data[i*4+2]=v;data.data[i*4+3]=255}ctx.putImageData(data,0,0);this.cache.set(key,canvas);return canvas}
 maskImage(artifact){
  if(artifact.encoding!=='rle'||!artifact.width||!artifact.height||!Array.isArray(artifact.runs))return null;
  const key=`mask:${this.model?.result?.runId}:${artifact.nodeId}:${artifact.id||artifact.width+'x'+artifact.height}`;if(this.cache.has(key))return this.cache.get(key);
  const canvas=el('canvas');canvas.width=artifact.width;canvas.height=artifact.height;const ctx=canvas.getContext('2d');if(!ctx)return null;const data=ctx.createImageData(canvas.width,canvas.height),max=canvas.width*canvas.height;
  for(let r=0;r+1<artifact.runs.length;r+=2){const start=Math.max(0,artifact.runs[r]),end=Math.min(max,start+artifact.runs[r+1]);for(let i=start;i<end;i++){const p=i*4;data.data[p]=164;data.data[p+1]=239;data.data[p+2]=195;data.data[p+3]=255}}
  ctx.putImageData(data,0,0);this.cache.set(key,canvas);return canvas;
 }
 drawOverlays(ctx,artifacts,scale,frame={}){
  const pointRadius=3/scale,originX=frame.originX||0,originY=frame.originY||0,toScreen=p=>({x:originX+p.x*scale,y:originY+p.y*scale}),toImage=p=>({x:(p.x-originX)/scale,y:(p.y-originY)/scale}),labels=[],markers=[];
  const points=artifacts.flatMap(a=>a.type==='points'?a.points||[]:[]),evidence=artifacts.find(a=>a.type==='evidence')?.data||{},center=points.find(p=>p.role==='selected-center')||evidence.centerFit?.center||artifacts.find(a=>a.type==='sectors')?.center;
  const outline=artifacts.flatMap(a=>a.type==='contours'?(a.contours||[]).filter(c=>c.role==='outer').flatMap(c=>c.points||[]):[]),radius=center?(outline.length?outline:points.filter(p=>/peak|tooth/.test(p.role||''))).reduce((max,p)=>Math.max(max,Math.hypot(p.x-center.x,p.y-center.y)),0):0,radial=center&&radius?{center:toScreen(center),radius:radius*scale}:undefined;
  const mark=(p,radius)=>markers.push({...toScreen(p),radius}),label=(text,p,color,kind='point')=>{if(!p||!finite(p.x)||!finite(p.y))return;ctx.font=`${11/scale}px -apple-system, sans-serif`;labels.push({id:`overlay-${labels.length}`,text:String(text),color,anchor:toScreen(p),width:ctx.measureText(String(text)).width*scale+8,height:17,...(['peak','center','missing'].includes(kind)&&radial?{radial}:{}),kind})};
  for(const artifact of artifacts){
   if(artifact.type==='contours')for(const [index,contour]of (artifact.contours||[]).entries()){const points=contour.points||[],color=contour.role==='hole'?'#84ccff':colors[index%colors.length];if(!points.length)continue;ctx.save();ctx.globalAlpha=.65;ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.strokeStyle=color;ctx.lineWidth=1/scale;ctx.stroke();ctx.restore()}
   if(artifact.type==='points')for(const [index,p]of (artifact.points||[]).entries()){if(!finite(p.x)||!finite(p.y))continue;const role=p.role||'',tooth=/peak|tooth/.test(role)||/^[齿齒]\s*\d+/.test(p.label||''),adopted=role==='selected-center',hole=['hole','hole-center'].includes(role)&&!!p.label,topology=['CLOSED','MISSING','OPEN_TO_EXTERIOR','UNKNOWN'].includes(role)&&!!p.label,identified=tooth||adopted||hole||topology;if(!identified&&!this.showDiagnostics)continue;const color=tooth?'#f4c67f':/MISSING|OPEN_TO_EXTERIOR/.test(role)?'#ffb8a3':adopted?'#a4efc3':'#84ccff';mark(p,identified?3:1.2);ctx.save();ctx.globalAlpha=identified?1:.22;ctx.beginPath();ctx.arc(p.x,p.y,identified?pointRadius:pointRadius*.4,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.restore();if(identified&&p.label)label(p.label,p,color,tooth?'peak':adopted||hole?'center':'point')}
   if(artifact.type==='circles')for(const [index,circle]of (artifact.circles||[]).entries()){const p=circle.center,r=circle.radius,color=colors[index%colors.length];if(!p||!finite(p.x)||!finite(p.y)||!finite(r)||!circle.selected&&!this.showDiagnostics)continue;ctx.save();ctx.globalAlpha=circle.selected?.7:.22;ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.strokeStyle=color;ctx.lineWidth=(circle.selected?1.5:1)/scale;ctx.stroke();if(circle.selected){mark(p,7);ctx.beginPath();ctx.moveTo(p.x-6/scale,p.y);ctx.lineTo(p.x+6/scale,p.y);ctx.moveTo(p.x,p.y-6/scale);ctx.lineTo(p.x,p.y+6/scale);ctx.stroke()}ctx.restore();if(circle.selected&&circle.displayLabel)label(circle.displayLabel,p,color)}
   if(artifact.type==='sectors')for(const sector of artifact.sectors||[]){const p=artifact.center,r=artifact.radius,start=sector.startAngleRad;let end=sector.endAngleRad;if(!finite(start)||!finite(end)||!p||!finite(r))continue;if(end<=start)end+=Math.PI*2;ctx.save();ctx.strokeStyle='#ffb8a3';ctx.lineWidth=1.8/scale;ctx.setLineDash([6/scale,4/scale]);ctx.beginPath();ctx.arc(p.x,p.y,r,start,end);ctx.stroke();ctx.setLineDash([]);for(const [markerIndex,marker] of (sector.expectedMarkers||(sector.expectedAnglesRad||[]).map(angle=>({angleRad:angle,point:{x:p.x+r*Math.cos(angle),y:p.y+r*Math.sin(angle)}}))).entries()){const angle=marker.angleRad,point=marker.point;if(!finite(angle)||!point||![point.x,point.y].every(finite))continue;mark(point,5);ctx.beginPath();ctx.arc(point.x,point.y,4/scale,0,Math.PI*2);ctx.stroke();label('M'+(markerIndex+1),point,'#ffb8a3','missing')}ctx.restore()}
  }
  const layout=layoutOverlayLabels(labels,{markers:[...markers,...(frame.reserved||[])],viewport:{x:0,y:0,width:frame.width||ctx.canvas.width,height:frame.height||ctx.canvas.height}});this.lastOverlayLabelLayout=layout;
  ctx.save();ctx.lineWidth=.8/scale;for(const item of layout.placed){const from=toImage(item.leader.from),to=toImage(item.leader.to);ctx.strokeStyle=item.color;ctx.globalAlpha=.7;ctx.beginPath();ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);ctx.stroke()}
  ctx.globalAlpha=1;ctx.font=`${11/scale}px -apple-system, sans-serif`;ctx.textBaseline='middle';for(const item of layout.placed){const box=toImage(item.box);ctx.fillStyle='#0b151cee';ctx.fillRect(box.x,box.y,item.box.width/scale,item.box.height/scale);ctx.fillStyle=item.color;ctx.fillText(item.text,box.x+4/scale,box.y+item.box.height/2/scale)}ctx.restore();
 }
 paintCurves(canvas,curves){
  const surface=this.canvasContext(canvas);if(!surface)return;const {ctx,width,height}=surface,pad={left:45,right:14,top:23,bottom:26},all=curves.flatMap(c=>(c.points||[]).filter(p=>finite(p.x)&&finite(p.y)));if(!all.length){this.drawNotice(ctx,width,height,'尚无曲线取样');return}
  let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;for(const p of all){xmin=Math.min(xmin,p.x);xmax=Math.max(xmax,p.x);ymin=Math.min(ymin,p.y);ymax=Math.max(ymax,p.y)}if(xmax===xmin)xmax=xmin+1;if(ymax===ymin)ymax=ymin+1;const px=x=>pad.left+(x-xmin)/(xmax-xmin)*(width-pad.left-pad.right),py=y=>height-pad.bottom-(y-ymin)/(ymax-ymin)*(height-pad.top-pad.bottom);
  ctx.strokeStyle='#395361';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad.left,pad.top);ctx.lineTo(pad.left,height-pad.bottom);ctx.lineTo(width-pad.right,height-pad.bottom);ctx.stroke();ctx.font='9px -apple-system, sans-serif';ctx.fillStyle='#9fb9c4';ctx.fillText(number(ymax),3,pad.top+4);ctx.fillText(number(ymin),3,height-pad.bottom);ctx.fillText(number(xmin),pad.left,height-10);ctx.fillText(number(xmax),width-pad.right-ctx.measureText(number(xmax)).width,height-10);
  curves.forEach((curve,index)=>{const color=colors[index%colors.length],points=(curve.points||[]).filter(p=>finite(p.x)&&finite(p.y));ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(px(p.x),py(p.y)):ctx.moveTo(px(p.x),py(p.y)));ctx.strokeStyle=color;ctx.lineWidth=1.4;ctx.stroke();ctx.fillStyle=color;ctx.fillText(curve.label||curve.id||'曲线',pad.left+index*150,13);if(finite(curve.threshold)){ctx.save();ctx.setLineDash([4,3]);ctx.beginPath();ctx.moveTo(px(curve.threshold),pad.top);ctx.lineTo(px(curve.threshold),height-pad.bottom);ctx.strokeStyle='#f4c67f';ctx.stroke();ctx.restore()}});const first=curves[0];ctx.fillStyle='#a6bec9';const xlabel=first.xLabel||'取样位置';ctx.fillText(xlabel,Math.max(pad.left,width/2-ctx.measureText(xlabel).width/2),height-10);
 }
}
function mKey(image){return `${image?.id||''}:${image?.sha256||''}`}

