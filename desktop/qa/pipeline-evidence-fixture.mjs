// Authored test proposals, never imported by product code or used as automatic
// Agent rationale. A live model must author its own case-specific justification.
import {createPipelinePlan,OPERATOR_REGISTRY} from '../src/pipeline-registry.js';
import {expectedPipelineParameterSource} from '../src/pipeline-evidence-contract.js';

const toolReasons={
  'image.grayscale':'本测试目标依强度及形状，不使用颜色识别；先核对输入强度表示，若原图已是强度影像就保留原值，不把灰阶称为本图分割改善的证明。',
  'segment.otsu':'先尝试以全域强度分布分开前景与背景，产生可检查的遮罩；需查看分布与实际遮罩。强度最大类间差异不能单独证明工件分割正确。',
  'regions.components':'量测与孔数需要同一对象的实际轮廓及封闭背景；使用连通拓朴并要求唯一合格候选，歧义时停止，不任意采最大块背景。',
  'shape.gear':'只有实际外轮廓存在可解释的径向周期、齿根与齿峰支持时才采齿轮模型；由原始支持量测，不能用期望齿数反推观测。',
  'geometry.annulus':'把双圆模型作为待验证假设，分别拟合外边缘与唯一内孔，核对覆盖及残差；若对象不支持双圆，保留诊断而不是强行输出合格尺寸。',
  'topology.holes':'目标为观察到的封闭孔数，使用前景内的封闭背景拓朴；未提供名义孔位时不推断缺孔或外连孔，也不假设目前图一定存在圆孔。',
  'rules.evaluate':'只比较本次有效量测与明确提出的规格；规格留空时维持 UNKNOWN/SPEC_MISSING，不能由样本答案或演算法默认猜测公差。',
};
const suffix={'image.grayscale':'grayscale-conversion','segment.otsu':'otsu-polarity','regions.components':'component-candidates','shape.gear':'feature-evidence','geometry.annulus':'feature-evidence','topology.holes':'feature-evidence','rules.evaluate':'rule-evaluation'};
const omittedReasons={
  polarity:'auto 是工程策略，依实际边界深色比例判断极性；仍须检查边界主要为背景的前提，没有比较两极性分割准确率。',
  threshold:'未手填门槛；一般强度影像比较全部256个 Otsu 分数并取首个最大值。若已是0/255标签则直接沿用，不冒称执行过最优阈值搜寻。',
  selection:'使用 unique 工程策略，只接受唯一合格对象，多候选时不得悄悄退回最大面积。',
  componentId:'此案未指定候选编号；由唯一合格候选条件决定，歧义时需工程师明选，不能编造人工选择。',
  minArea:'12 px² 是算子的固定噪点过滤默认，并非本图最佳值；需检查实际候选面积及被排除者。',
  excludeBoundary:'默认排除接触影像边界的候选，因完整轮廓与孔拓朴需要边界支持；这是工程前提而非学得的背景分类。',
  expectedTeeth:'没有明确名义齿数，不从本图观测峰数倒填规格；只保留可支持的观测齿数。',
  sampleCount:'依实际初始外圆半径使用 ceil(2πr)，下限360及上限1440的工程采样策略，不宣称搜寻过最佳采样数。',
  smoothingWindow:'依实测齿距使用0.12比例并取奇数窗口及最少3点；本图邻域实算只检查敏感性，并不选定全域最优值。',
  minProminence:'使用实测径向范围的0.23比例及1.1px下限，属工程公式；需核对实算峰支持与邻域比较，并非制造公差。',
  minPeakDistance:'使用实测齿距的0.48比例及最少3采样格；检查真实齿距及参数比较，不宣称此值是所有图的最佳值。',
  maxRelativeResidual:'0.025 是拟合品质的工程默认比例；与1px允许量组合检查实测残差，不当作尺寸公差或正确率。',
  maxResidualPx:'1px 是拟合品质的工程默认允许量；与半径比例共同检查实际残差，没有在本图搜寻最佳值。',
  minAngularCoverageDeg:'300度是圆拟合支持覆盖的工程默认；必须查看真实支持覆盖，不把缺少弧段的圆外推称为已量测。',
  expectedPositions:'未提供名义孔位或标定配准，只计观察到的封闭孔，不推测缺孔或外连孔的名义位置。',
  positionTolerancePx:'3px 是孔位比对工程默认；没有名义孔位时不作缺孔推断，不能把这个默认当成正式位置公差。',
  minHoleArea:'0px² 默认保留每个分割得到的封闭孔，需查看孔面积及遮罩；这个默认不是经标签调优的噪点门槛。',
};

export function pipelineFixtureProposal({task='holes',goal='计算观察到的封闭孔数',parameters={},rules=[]}={}){
  const plan=createPipelinePlan({task,parameters,rules});plan.provenance={source:'agent'};
  const justifications={};
  for(const node of plan.nodes){
    node.parameterSources=Object.fromEntries(Object.keys(node.params).map(name=>[name,'agent-proposal']));
    const artifact={kind:'artifact',type:'evidence',id:suffix[node.op]};
    const check=node.op==='shape.gear'?{kind:'gate',id:'gear.parameter_count_agreement'}:node.op==='geometry.annulus'?{kind:'gate',id:'annulus.outer.rms'}:node.op==='topology.holes'?{kind:'gate',id:'holes.complete_boundary'}:{kind:'execution-status',allowed:['OK']};
    justifications[node.id]={tool:{reason:`目标「${goal}」。${toolReasons[node.op]}`,expectedEvidence:[artifact]},parameters:Object.keys(OPERATOR_REGISTRY[node.op].params).map(name=>({name,source:expectedPipelineParameterSource(node,plan,name),reason:name==='rules'?(rules.length?'此规格清单由测试作者明确提出作方案提案，保留来源供人工核对，不冒称已由工程师批准或由像素推导。':'测试作者明确留空规格，不把未知公差转成默认合格；保留量测及 UNKNOWN。'):Object.hasOwn(node.params,name)?`测试作者在方案明确提出 ${name}=${JSON.stringify(node.params[name])}，它是 Agent 提案而非已核准人工规格；执行后核对真实效果与限制，未宣称此值最优。`:omittedReasons[name],verification:artifact})),boundaries:[{condition:node.op==='shape.gear'?'已执行的局部参数组合应给出一致的观测齿数；不一致时只能保留模型诊断。':node.op==='geometry.annulus'?'外缘需有已执行并通过的圆拟合 RMS 品质检查，否则双圆模型前提未成立。':node.op==='topology.holes'?'对象轮廓不能接触影像边缘，否则封闭孔拓朴的完整性未成立。':'本步输入与实际执行必须成立，失败或歧义时不得采用下游数值。',check,onFailure:'UNKNOWN'}]};
  }
  return {task,goal,parameters,rules,justifications};
}
