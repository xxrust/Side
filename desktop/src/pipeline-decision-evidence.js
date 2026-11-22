import {OPERATOR_REGISTRY} from './pipeline-registry.js';
const finite=Number.isFinite;
export const decisionSourceLabel=value=>({human:'人工设置',manual:'人工设置',user:'方案提供',user_specification:'用户规格',agent:'Agent 提出','agent-proposal':'Agent 提案',plan:'方案设置','operator-default':'内置默认',engineering_default:'工程默认',computed_from_pixels:'本图推导','data-derived':'本图推导',not_supplied:'未提供',input:'原图输入',unknown:'未记录'})[value]||value||'未记录';
export const decisionParameterLabel=name=>({threshold:'分割阈值',polarity:'前景极性',selection:'候选选择方式',componentId:'指定候选 ID',minArea:'最小区域面积',excludeBoundary:'排除触边对象',expectedTeeth:'规格齿数',sampleCount:'角度取样数',smoothingWindow:'平滑窗口',minProminence:'峰突出度',minPeakDistance:'峰距',countAgreementRequired:'参数比较齿数一致',maxPitchVariation:'齿距变异闸值',maxUnsupportedAngleDeg:'最大未支持角度',minRootConcavityPx:'最小齿根凹陷',minSupportedRootFraction:'齿根支持比例',maxRadialModulationRatio:'径向起伏上限',tipCapDropPx:'齿帽下降幅度',workpieceCenter:'采用的齿形中心',maxRelativeResidual:'相对 RMS 闸值',maxResidualPx:'RMS 像素闸值',minAngularCoverageDeg:'角度覆盖闸值',minHoleArea:'最小孔面积',positionTolerancePx:'位置匹配公差',expectedPositions:'规格孔位置',connectivity:'背景连通方式',rules:'用户规格'})[name]||name;
const specs=node=>node?.params||node?.parameters||{};
const byPath=(object,path)=>path.split('.').reduce((value,key)=>value?.[key],object);
const evidenceOf=trace=>(trace?.artifacts||[]).filter(a=>a.type==='evidence').map(a=>a.data||{}).reduce((out,value)=>({...out,...value}),{});
const metric=(label,value,unit='')=>({label,value,unit});
const noComparison='未比较其他工具；固定流程的选择不能称为最优。';
const gateSource=value=>{if(value&&typeof value==='object')return Object.entries(value).map(([key,item])=>`${key}：${gateSource(item)}`).join('，');return value==null?'未提供':typeof value==='string'?decisionSourceLabel(value):String(value)};
function choices(plan,node,trace){
 const saved=trace?.decision?.parameterChoices||trace?.parameterChoices;
 if(saved)return saved.map(item=>({...item,label:decisionParameterLabel(item.name)}));
 const configured=specs(node),schema=OPERATOR_REGISTRY[node?.op||node?.operator]?.parameterSchema?.properties||{},names=new Set([...Object.keys(schema),...Object.keys(configured)]);
 return [...names].map(name=>{const supplied=Object.hasOwn(configured,name),source=supplied?(node?.parameterSources?.[name]||plan?.provenance?.source||'plan'):schema[name]?.default!==undefined?'operator-default':'not_supplied';return {name,label:decisionParameterLabel(name),value:supplied?configured[name]:schema[name]?.default,source,setBy:source,status:'not-recorded',method:supplied?'prescribed-value':'not-executed',derivation:{source:supplied?'plan':source},reason:supplied?'已保存于方案；尚无当次实算选择依据。':'只列已宣告的内置默认；本图推导值需试跑后取得。',comparison:{performed:false,claim:'尚无当次比较。'}}});
}
/** A read-only adapter. No feature measurements or alternative algorithm runs happen here. */
export function buildPipelineDecisionEvidence({plan,node,trace,result,current=false}={}){
 const definition=OPERATOR_REGISTRY[node?.op||node?.operator],op=node?.op||node?.operator,uncertain=trace?.status!=='OK'||trace?.featureStatus==='UNKNOWN'||op==='rules.evaluate'&&result?.nodes?.some(n=>n.featureStatus==='UNKNOWN'),status=current?(uncertain?'DIAGNOSTIC':'CURRENT'):result?'STALE':'NOT_RUN',decision=current?trace?.decision:null;
 const audit=trace?.deliveryAudit||result?.deliveryAudit?.nodes?.find(item=>item.nodeId===node?.id)||null;
 const model={schema:'agentcv-pipeline-decision-view-1',op,nodeId:node?.id,title:definition?.title||'本步选择依据',status,binding:{pipelineId:plan?.id,pipelineRevision:plan?.revision,runId:current?result?.runId:null},toolChoice:decision?.toolChoice||{op,source:plan?.provenance?.source||'unknown',status:'not-recorded',reason:null,alternativesCompared:false},justification:(current?trace?.justification:null)||node?.justification||null,parameterChoices:choices(plan,node,current?trace:null),boundaries:current?(decision?.boundaries||trace?.boundaries||[]).map(item=>typeof item==='string'?{message:item}:item):[],deliveryAudit:current?audit:null,figures:[]};
 if(!current||!trace||!trace.decision){if(current&&trace&&!trace.decision){model.status='LEGACY';model.parameterChoices=choices(plan,node,null)}model.figures=[{id:'unavailable',kind:'empty',title:model.status==='LEGACY'?'未保存选择依据，需新版重跑':status==='STALE'?'旧证据已隐藏':'尚未实算',note:'方案工具与已填设置仍可查看。本图实算比较与门槛数值需重新试跑；不沿用旧图。',metrics:[],parameterNames:[]}];return model}
 const artifacts=trace.artifacts||[],evidence=evidenceOf(trace),summary=trace.outputSummary||{},p=trace.parameters||{},measurements=result?.measurements||{},refs=artifacts.map(a=>a.id),figures=model.figures;
 const add=figure=>figures.push({metrics:[],parameterNames:[],evidenceRefs:refs,...figure});
 add({id:'input-output',kind:'input-output',title:'输入 → 本步输出',data:{nodeId:node.id},note:`${model.toolChoice.reason} ${model.toolChoice.comparison?.performed?'已保存比较另列，仅限记录的范围。':noComparison}`,metrics:[metric('本步状态',trace.featureStatus==='UNKNOWN'?'诊断候选':trace.status),metric('实算耗时',trace.durationMs,'ms')]});
 const histogram=artifacts.find(a=>a.type==='histogram');
 if(op==='image.grayscale'){
  const conversion=artifacts.find(a=>a.id.endsWith(':grayscale-conversion'))?.data||{},weights=decision.parameterChoices?.find(c=>c.name==='luminanceWeights'),applied=conversion.applied===true,upstream=conversion.upstreamGrayProvenance;
  const note=summary.executionMode==='pass-through'?'本步只 round / clamp 已提供强度，沿用原有灰阶／二值内容；没有重新选用 RGB 亮度转换，没有增加新的图像信息。':applied?`本步实际执行 ${conversion.formula||'固定亮度转换'}；未比较其他灰阶方法。`:`本步只 round / clamp 已提供的灰阶。${upstream?'已知上游来源另列于参数依据。':'上游 RGB 转换系数未记录，不能宣称本步重新套用 RGB 公式。'} 未比较其他方法。`;
  if(histogram)add({id:'gray-histogram',kind:'histogram',title:'灰阶亮度分布',data:histogram,note,parameterNames:['luminanceWeights','grayQuantization'],metrics:[metric('灰阶级数',histogram.values?.filter(v=>v>0).length),metric('本步 RGB 转换',applied?'有':'无'),metric('输入表示',weights?.observedValues?.inputRepresentation)]});
 }
 if(op==='segment.otsu'){
  const bypassed=histogram?.selectionMethod==='binary-input-pass-through';
  if(histogram)add({id:'otsu-histogram',kind:'histogram',title:bypassed?'输入已有 0／255，沿用二值标记':'亮度直方图与本次阈值',data:histogram,parameterNames:['threshold'],note:bypassed?'本图只有 0 与 255。127 只分开既有标记；没有执行 Otsu 256 阈值搜寻，也没有选出最优阈值。':'橘线为采用阈值；若存在同值最大区间，区间本身不代表更高辨识正确率。',metrics:bypassed?[metric('二值分隔标记',127),metric('阈值搜寻','未执行')]:[metric('采用阈值',histogram.threshold??summary.threshold),metric('最大值候选',histogram.optimalThresholds?.length)]});
  if(histogram?.betweenClassVariance?.length)add({id:'otsu-variance',kind:'variance',title:'类间变异比较与同值平台',data:histogram,parameterNames:['threshold'],note:histogram.tieBreak?.reason||histogram.tieBreak||'只比较本图 0–255 的分割阈值；类间变异不是工件辨识准确率。',metrics:[metric('同值平台',histogram.optimalPlateaus?.length),metric('采用阈值',histogram.threshold??summary.threshold)]});
  if(finite(summary.borderDarkRatio))add({id:'otsu-polarity',kind:'bars',title:'极性：影像边界的亮暗比例',data:{bars:[{label:'深色边界',value:summary.borderDarkRatio},{label:'浅色边界',value:1-summary.borderDarkRatio}],max:1},parameterNames:['polarity'],note:'只以影像边界推估背景方向；边界比例相近时应拒判或明确指定极性。',metrics:[metric('采用前景',summary.polarity),metric('深色边界比例',summary.borderDarkRatio)]});
 }
 if(op==='regions.components'){
  const candidates=evidence.candidates||summary.candidates||[];
  for(let start=0;start<candidates.length;start+=5)add({id:`components-${start}`,kind:'components',title:`候选面积与排除依据 ${start+1}–${Math.min(candidates.length,start+5)}`,data:{candidates:candidates.slice(start,start+5),selectedId:summary.selectedComponentId??evidence.selectedComponentId,minArea:p.minArea},parameterNames:['selection','componentId','minArea','excludeBoundary'],note:`面积排名不是辨识概率。最小面积为设置闸值，未记录寻优。${evidence.candidatesTruncated||summary.candidatesTruncated?`仅保存／展示前 ${candidates.length} 笔，非全部候选。`:''}`,metrics:[metric('候选总数',summary.candidateCount??evidence.candidateCount),metric('符合条件',summary.eligibleCount??evidence.eligibleCount),metric('最小面积',p.minArea,'px²')]});
 }
 if(op==='shape.gear'){
  const shared={evidence,measurements,parameters:p,gates:decision.gates||[],featureStatus:trace.featureStatus},gallery=[['outline','原图：真轮廓与采用齿峰'],['centers','中心：真正采用的拟合支持'],['tooth','单齿：原图支持与局部曲线'],['gaps','缺口：相邻峰与规格推定位置']].map(([stage,title])=>({id:`gear-${stage}`,kind:'gear-object',title,data:{...shared,stage},parameterNames:stage==='centers'?['workpieceCenter']:stage==='tooth'?['sampleCount','tipCapDropPx','minRootConcavityPx']:stage==='gaps'?['expectedTeeth']:[],metrics:[],evidenceRefs:refs,note:stage==='tooth'?'选齿后同步核对原图支持、平滑窗口、峰突出度、峰距和根部检查。菱形为投影检查，蓝点才是保存的实际支持。':stage==='centers'?'只展示最后真正采用的 refinement circle 与其支持点；孔中心独立量测，没有拿它选齿形中心。':stage==='gaps'?'空心候选由规格与相邻实测峰推定；虚线弧不是实际缺损范围。':'本图先看真轮廓与采用点；点齿号进入单齿核对，用前一步／后一步切换处理图。'}));figures.unshift(...gallery);
  const sweep=evidence.parameterSweep,b=sweep?.binding,sweepCurrent=b&&b.runId===result.runId&&b.pipelineId===plan.id&&b.pipelineRevision===plan.revision&&b.nodeId===node.id&&b.imageSha256===result.image?.sha256;if(sweep?.schema==='agentcv-gear-sweep-1'&&sweep.fixedCenter===true&&sweepCurrent){for(const axis of sweep.axes||[])add({id:`gear-sweep-${axis.parameterName}`,kind:'gear-sweep',title:`单轴试算：${decisionParameterLabel(axis.parameterName)}`,data:{...shared,sweep,axis},parameterNames:[axis.parameterName],note:'固定本次采用中心，其余参数不变。散点仅代表已实际试过的值；未试区间不是可用范围，也不自动修改原采用设置。'})}else add({id:'gear-sweep-unavailable',kind:'empty',title:'尚未保存当次单轴试算',parameterNames:['smoothingWindow','minProminence','minPeakDistance'],note:'本次没有保存且绑定当前图像／试跑的固定中心扫描。请重跑取得；五组局部比较仍可另看，不能冒充可用范围。'});
  const spectrum=evidence.spectralCandidates||[];for(let start=0;start<spectrum.length;start+=5)add({id:`gear-spectrum-${start}`,kind:'bars',title:'为何试径向周期模型：实际频率候选',data:{bars:spectrum.slice(start,start+5).map(row=>({label:`频率 ${row.frequency}`,value:row.amplitudePx}))},note:'径向曲线存在这些实测频率成分，因此可试周期齿形模型。频率强度不等于齿数，也未比较其他算法族。',metrics:[metric('采用频率',evidence.periodicity?.dominantFrequency),metric('振幅',evidence.periodicity?.amplitudePx,'px'),metric('径向范围',evidence.periodicity?.radialRangePx,'px')]});
  const comparisons=evidence.parameterComparisons||[],baseline=comparisons.findIndex(c=>c.baseline===true),selectedBaseline=baseline>=0?baseline:0;
  if(comparisons.length)add({id:'gear-comparisons',kind:'gear-comparisons',title:'本图五组参数邻域比较',data:{comparisons,baselineIndex:selectedBaseline,radialCurve:evidence.radialCurve||[],peaks:evidence.peaks||[]},parameterNames:['smoothingWindow','minProminence','minPeakDistance','countAgreementRequired'],note:'基准组是本次采用设置；其余为局部扰动。峰数一致只描述已测邻域，不能称为最佳或通用稳定性保证。',metrics:[]});
  else add({id:'gear-no-comparisons',kind:'empty',title:'未取得参数比较',parameterNames:['smoothingWindow','minProminence','minPeakDistance'],note:'本次未保存可用候选比较，不补画成比较成功。'});
 }
 if(op==='geometry.annulus'){
  for(const [key,label,quality]of [['outerCircle','外圆',evidence.outerQuality],['innerCircle','内圆',evidence.innerQuality]]){const circle=measurements[key];if(!circle)continue;add({id:`ring-${key}`,kind:'ring-gates',title:`${label}：实际残差与品质闸值`,data:{circle,quality:quality||{},minCoverage:p.minAngularCoverageDeg},parameterNames:['maxRelativeResidual','maxResidualPx','minAngularCoverageDeg'],note:'工程闸值用于拒绝不适用的圆模型；它不是工件公差、尺寸误差上界或准确率。',metrics:[metric('RMS',circle.rmsResidual,'px'),metric('RMS 闸值',quality?.rmsAllowancePx,'px'),metric('角度覆盖',circle.angularCoverageDeg,'°'),metric('采用条件',quality?.accepted===true?'符合':quality?.accepted===false?'不符合':'未评估')]})}
 }
 if(op==='topology.holes'){
  const holes=[...(evidence.holes||[]).map(h=>({...h,included:true})),...(evidence.ignoredHoles||[]).map(h=>({...h,included:false}))],cutoff=p.minHoleArea??summary.parameters?.minHoleArea?.value;
  for(let start=0;start<holes.length;start+=5)add({id:`holes-area-${start}`,kind:'bars',title:'逐孔面积与最小面积闸值',data:{bars:holes.slice(start,start+5).map(h=>({label:h.id,value:h.area,accepted:h.included,reason:h.included?'封闭且达面积条件':'低于最小面积'})),threshold:cutoff},parameterNames:['minHoleArea'],note:'这些面积来自封闭背景区；未提供位置规格时，不推定缺孔或外连孔。',metrics:[metric('纳入孔数',evidence.holes?.length),metric('排除孔数',evidence.ignoredHoles?.length),metric('最小孔面积',cutoff,'px²')]});
  const topology=evidence.expectedPositionComparisons||[];for(const row of topology)add({id:`hole-topology-${row.expectedId}`,kind:'topology',title:`${row.expectedId}：实际连通状态`,data:row,parameterNames:['expectedPositions','positionTolerancePx','connectivity'],note:row.reason||'规格位置与实测孔一对一比对；位置规格不等于检出的孔中心。',metrics:[metric('拓朴',row.status),metric('距离',row.distancePx,'px'),metric('周边材料比例',row.foregroundSupport)]});
  if(!holes.length)add({id:'holes-empty',kind:'empty',title:'本图未取得封闭孔',parameterNames:['minHoleArea'],note:'没有封闭孔证据；不能把没有侦测到孔直接当作合格。'});
 }
 if(op==='rules.evaluate'){
  const evaluation=evidence.rules?evidence:result.classification||{},rows=evaluation.rules||[];
  if(!rows.length)add({id:'rules-missing',kind:'rules',title:'规格未提供，保留 UNKNOWN',data:{rules:[]},parameterNames:['rules'],note:'量测可以保留。没有用户规格时，不画合格范围、不给 PASS。',metrics:[metric('规格条件',0),metric('品质判定','UNKNOWN')]});
  for(const row of rows)add({id:`rule-${row.id}`,kind:'rules',title:`${row.measurement}：量测与规格`,data:{rules:[{...row,measured:row.actual??byPath(measurements,row.measurement)}]},parameterNames:['rules'],note:evaluation.status==='UNKNOWN'?'本次总判定仍为 UNKNOWN；个别数值落在范围内不能覆盖特征或标定的不确定性。':'规格来自用户／方案；此图只核对本次量测与指定上下限。',metrics:[metric('本次量测',row.actual,row.unit),metric('条件结果',row.status),metric('总判定',evaluation.status)]});
 }
 for(const [index,boundary]of (Array.isArray(model.justification?.boundaries)?model.justification.boundaries:[]).entries()){
  if(!boundary||typeof boundary!=='object')continue;
  const checked=model.deliveryAudit?.sections?.boundaries?.rows?.find(row=>row.index===index),failure={STOP:'停止',UNKNOWN:'保留 UNKNOWN',REQUEST_HUMAN:'要求人工复核'}[boundary.onFailure]||'未提供处理方式',note=`${boundary.condition||'本案适用前提待补'}；不成立时：${failure}。${checked?.status==='COMPLETE'?'本次检查已保存，仅限本图。':'这是作者提出的前提；本图核对尚未完成。'}`;
  add({id:`authored-boundary-${index}`,kind:'boundary',title:`本案适用前提 ${index+1}`,data:{boundary:{code:'AUTHOR_BOUNDARY',message:note}},boundary:true,note,evidenceRefs:checked?.evidenceRefs||[]});
 }
 model.gates=decision.gates||[];
 for(let start=0;start<model.gates.length;start+=4){const gates=model.gates.slice(start,start+4),formulas=gates.filter(g=>g.thresholdSources).map(g=>`${g.id} 闸值推导：${gateSource(g.thresholdSources)}`).join('；');add({id:`acceptance-gates-${start}`,kind:'gates',title:`实际模型闸值 ${start+1}–${Math.min(start+4,model.gates.length)}`,data:{gates},parameterNames:gates.map(g=>g.parameterName||g.id),boundary:true,note:`按保存的执行阶段显示符合／拒判／未评估。工程模型闸不是制造公差或准确率，没有寻优。${formulas}`,evidenceRefs:[...new Set(gates.flatMap(g=>g.evidenceRefs||[]))]})}
 // Every saved limitation remains reachable without hiding text in a scroll region.
 for(const [index,boundary]of model.boundaries.entries()){const chunks=String(boundary.message||boundary.code).match(/.{1,135}/gs)||['未记录'];for(const [page,note]of chunks.entries())add({id:`boundary-${index}-${page}`,kind:'boundary',title:`适用边界 · ${boundary.code} ${page+1}/${chunks.length}`,data:{boundary},boundary:true,note,evidenceRefs:boundary.evidenceRefs||[]})}
 if(status==='DIAGNOSTIC'&&['shape.gear','geometry.annulus','topology.holes','rules.evaluate'].includes(op))for(const figure of figures)figure.metrics=figure.metrics.map(item=>({...item,label:'候选 · '+item.label}));
 model.figures=figures;return model;
}

export function validatePipelineDecisionEvidence(model){
 const errors=[];if(model?.schema!=='agentcv-pipeline-decision-view-1')errors.push('SCHEMA');if(!model?.op||!model?.nodeId)errors.push('NODE');if(!Array.isArray(model?.figures)||!model.figures.length)errors.push('FIGURES');
 const kinds=new Set(['empty','input-output','histogram','variance','bars','components','gear-object','gear-sweep','gear-comparisons','gates','ring-gates','topology','rules','boundary']);for(const figure of model?.figures||[]){if(!figure.id||!kinds.has(figure.kind)||typeof figure.title!=='string')errors.push('FIGURE_SCHEMA');if(['STALE','LEGACY'].includes(model.status)&&figure.kind!=='empty')errors.push('STALE_FIGURE')}
 return {valid:errors.length===0,errors};
}
