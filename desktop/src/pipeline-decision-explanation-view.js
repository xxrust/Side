import {ToolExplanationView} from './tool-explanation-view.js';
import {OPERATOR_REGISTRY} from './pipeline-registry.js';
import {buildPipelineDecisionEvidence,decisionSourceLabel} from './pipeline-decision-evidence.js';
import {renderPipelineDecisionFigure,decisionFigureMetrics} from './pipeline-decision-figures.js';
import {selectGearSweep,gearFailureGates,gearGateLabel} from './gear-evidence-figures.js';
import './pipeline-decision-explanation-view.css';

const el=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=String(value);if(cls)e.className=cls;return e};
const sectionOut=value=>value==='limits'?'boundary':value;
const sectionIn=value=>value==='boundary'?'limits':value==='evidence'?'tool':value;
const sections=[['tool','为何用此工具'],['parameters','为何用这组参数'],['limits','适用边界']];
const records=value=>Array.isArray(value)?value:[];
const savedText=value=>typeof value==='string'?value.trim():'';
const mappedTool=op=>({'image.grayscale':'gray','segment.otsu':'binary','regions.components':'components','shape.gear':'measure','geometry.annulus':'measure','geometry.two_boundary':'measure','topology.holes':'measure','rules.evaluate':'decide'})[op]||'original';
const valueText=value=>value==null?'未提供':typeof value==='object'?Array.isArray(value)?`${value.length} 项`:Object.entries(value).map(([k,v])=>`${k}=${v}`).join('，'):String(value);
const stateNames={CURRENT:'当次实算',DIAGNOSTIC:'当次诊断，不能用于验收',NOT_RUN:'尚未试跑',STALE:'结果已失效，需重跑',LEGACY:'未保存选择依据，需新版重跑'};
const boundaryNames={TOOL_ALTERNATIVES_NOT_COMPARED:'未比较其他算法族；保存图指定的工具是试算起点，不能称为最佳工具。',COLOR_INFORMATION_LIMIT:'亮度流程不证明色彩、反射率或光照已校正；上游灰阶来源依保存记录核对。',OTSU_OBJECTIVE_LIMIT:'类间变异最大不是分割准确率。阴影、亮度相近及同值平台仍可能造成错误遮罩。',POLARITY_BORDER_ASSUMPTION:'自动极性假设影像边界主要是背景；边界判定及歧义闸值没有在本图寻优。',COMPONENT_DEFAULTS_UNTUNED:'最小面积与触边排除是明确工程策略；未以人工答案寻找最佳面积阈值。',RASTER_CONNECTIVITY:'前景采 8 连通、背景采 4 连通。分割多出的一条连线也可能改变孔的拓朴。',GEAR_BASE_NOT_OPTIMIZED:'基准组由指定值或工程公式产生。五组局部比较不能证明最佳参数或通用稳定性。',GEAR_MODEL_SCOPE:'齿数依赖径向支持、齿距、齿根深度及拟合品质。期望齿数是规格，不能当成实测齿数。',ANNULUS_GATES_NOT_OPTIMIZED:'残差与角度覆盖是拒判圆模型的工程闸值；未寻优，也不是制造公差。',HOLE_SPECIFICATION_SCOPE:'封闭孔是观察值。缺孔或外连的推论需要规格位置，不推定未提供的孔布局。',HOLE_THRESHOLDS_NOT_OPTIMIZED:'孔面积与位置公差来自方案或内置策略；没有在本图寻优。',SPECIFICATIONS_ARE_INPUTS:'上下限、目标数及位置应明确提供；缺规格或特征不确定时保留 UNKNOWN。',SPEC_MISSING:'尚未提供完整规格；保留量测但不判 PASS。',AGENT_RULE_PROPOSAL:'规则由 Agent 提出，执行不代表人工已提供或确认这个规格。',UNCALIBRATED:'目前没有有效物理标定。px 量测可保留，不能据此作 mm 合格判定。',NODE_NOT_EXECUTED:'上游未提供有效输出，本步未执行。不可沿用其他图片或上一轮的数字。'};
const limitationNames={'Lengths are in px; no physical calibration or acceptance tolerance was supplied.':'长度以 px 显示；未提供实际标定或制造公差。','Circle fits use segmented boundary pixels and inherit segmentation error.':'圆拟合使用分割轮廓，因此也承受分割误差。','Radial peak-to-valley and RMS describe this 2D boundary; they are not ISO roundness inspection or a tolerance acceptance decision.':'峰谷差与 RMS 描述本图的二维边界，不能替代标准圆度检验或公差判定。','Visible teeth are prominent radial peaks of the real segmented outer boundary; hidden undercuts and 3D geometry are not measured.':'可见齿来自分割外缘的显著径向峰；未量测隐藏凹槽或三维齿形。','Parameter agreement describes only the tested neighborhood on this raster and is not a stability guarantee.':'参数一致只描述本图已测的局部邻域，不保证其他条件的稳定性。','Workpiece center is estimated from outer-boundary or observed tooth-cap support; missing material and nonuniform segmentation can bias it.':'工件中心来自外缘或实际齿帽支持；缺料与不均匀分割仍可能造成偏差。','Hole topology is derived from the segmented mask; threshold changes can open or close narrow connections.':'孔拓朴来自分割遮罩；阈值改变可能打开或封闭狭窄连接。','Without expected positions, an absent hole or an opening into the exterior has no uniquely observable nominal location.':'没有规格位置时，无法唯一指定缺孔或外连孔应在的位置。'};
function parameterReason(p){
 if(p.status==='not-recorded')return '未保存本图的参数选用依据，待补；目前只列方案设置或已宣告默认，不能当作已比较或已验证。';
 if(p.method==='binary-input-pass-through')return '本图已有 0／255 标记，127 只是分隔标记；没有执行 256 阈值搜寻，没有选最佳阈值。';
 if(p.status==='not-needed')return '输入检查已确认无需 RGB 亮度转换。直接沿用已有强度值，没有重新套用权重，也没有选择最优灰阶方法。';
 if(p.nodeBypassed&&p.name==='grayQuantization')return '本步只保留／量化原有强度；没有增加新的灰阶内容，也未比较其他转换方法。';
 if(p.sweepAvailable)return '固定采用中心，只改这一个参数。点选已试值看峰数及实际失败闸值；未试区间不算可用范围，不以扫描替原采用值寻优。';
 if(p.status==='not-supplied'||p.value==null)return '尚未提供；不以 0 代填，也不推定规格。';
 if(p.status==='not-executed')return '本步未执行；这是方案设置或已宣告默认，本图实际值尚未取得。';
 if(p.name==='threshold')return p.derivation?.source==='data-derived'?'本图逐一计算 256 个阈值的 Otsu 类间变异，依保存的同值选择规则采用；不是分割准确率。':'方案直接指定阈值；本图 Otsu 比较仅供诊断，没有取代指定值。';
 if(p.name==='polarity')return p.value==='auto'?'由本图边界亮暗比例推导实际前景方向；判定及歧义闸值是固定策略，未比较两种极性的辨识品质。':'方案明确指定极性；边界比例另存供核对。';
 if(p.name==='luminanceWeights')return p.derivation?.applied?'保存记录显示 RGB 亮度公式实际在本步套用；未比较其他系数。':'本步没有重新套用 RGB 公式；已提供灰阶的上游转换，仅按保存的来源记录说明。';
 if(p.name==='grayQuantization')return '把已提供灰阶 round / clamp 到 0–255，保留原始解析度；未比较其他量化方法。';
 if(p.comparison?.candidates?.length)return '基准是本次采用值；下方五组真实曲线只测局部扰动，没有把候选峰数当成最优参数选择。';
 if(p.name.startsWith('rules'))return '这是保存方案提供的规格，不是像素推导的公差。图中只核对实测值与指定界限。';
 if(p.derivation?.source==='data-derived')return '以本图已保存的观察值及固定工程公式推导；谁设置策略与如何产生数值分开列出。';
 return p.setBy==='human'?'人工指定，修改后需重跑核对。未记录其他值的寻优比较。':p.setBy==='agent'||p.setBy==='agent-proposal'?'Agent 提出的保存值；不是人工确认的规格，也未经本图寻优。':'方案设置或内置工程策略；下图显示本次作用，未比较的值不称最佳。';
}
function parameterSummary(p){return `${savedText(p.authorReason)||(p.authorRequired===false?'内部派生项，以下为本次执行记录。':'本案参数选用理由待补。')} ${parameterReason(p)}`}
function sourceLines(p){
 const rows=[],append=(name,value)=>{if(value===undefined)return;if(value&&typeof value==='object'){if(!Object.keys(value).length)rows.push(`${name}：无`);else for(const [key,item]of Object.entries(value))append(`${name} · ${key}`,item)}else rows.push(`${name}：${valueText(value)}`)};
 append('保存值',p.value);if(p.effectiveValue!==undefined)append('本次实际采用',p.effectiveValue);append('推导公式',p.derivation?.formula);append('保存常数',p.derivation?.constants);if(p.derivation?.upstreamSource)append('上游来源',p.derivation.upstreamSource);append('设置策略来源',p.derivation?.policySource?decisionSourceLabel(p.derivation.policySource):undefined);
 for(const name of ['sampleCount','dominantFrequency','measuredPitchBins','radialRangeP95MinusP05'])if(p.observedValues?.[name]!==undefined)append('本图推导输入 · '+name,p.observedValues[name]);
 return rows.flatMap(row=>row.match(/.{1,83}/gs)||[]);
}

/** Uses the crystal-oscillator explanation component, including its actual layout and navigation. */
export class PipelineDecisionExplanationView extends ToolExplanationView {
 constructor(view){
  let owner;
  super({getReport:()=>owner.buildReport(),onHelp:()=>owner.showTeaching(),onRun:()=>{owner.close();view.perform(()=>view.onRun?.({plan:view.getModel().plan}))},valid:binding=>owner.isBindingCurrent(binding)});
  owner=this;this.view=view;this.dialog.id='pipelineDecisionExplanationDialog';this.dialog.classList.add('pipeline-decision-explanation');
  this.dialog.addEventListener('close',()=>{view.activeEvidenceSection=null;view.activeEvidenceParameter=null});
  this.dialog.addEventListener('keydown',event=>{if(/INPUT|SELECT|TEXTAREA/.test(event.target.tagName)||!['ArrowUp','ArrowDown'].includes(event.key)||!this.current?.facts?.kind?.startsWith('gear-'))return;event.preventDefault();this.moveTooth(event.key==='ArrowUp'?-1:1)});
 }
 isBindingCurrent(binding){const m=this.view.getModel();return binding?.imageId===m.image?.id&&binding?.pipelineId===m.plan?.id&&binding?.recipeRevision===m.plan?.revision&&binding?.nodeId===m.selected?.id&&(!binding.runId||m.current&&binding.runId===m.result?.runId)}
 buildReport(){
  const v=this.view,m=v.getModel(),model=buildPipelineDecisionEvidence({plan:m.plan,node:m.selected,trace:m.output,result:m.raw,current:m.current});this.model=model;this.workbenchModel=m;
  const definition=OPERATOR_REGISTRY[model.op],producerIds=Object.values(m.selected?.inputs||{}).map(value=>typeof value==='string'?value.split('.')[0]:value?.node),producer=m.result?.nodes.find(node=>producerIds.includes(node.id));
  this.environment={model,definition,trace:m.output,raster:m.image&&v.project.pixels?.get(m.image.id),inputGray:producer?.op==='image.grayscale',inputArtifacts:producer?.status==='OK'?v.nodeArtifacts(m,producer):[],outputArtifacts:m.current?v.nodeArtifacts(m):[],grayImage:r=>v.grayImage(r),maskImage:a=>v.maskImage(a),drawOverlays:(...args)=>v.drawOverlays(...args)};
  this.toolReason=savedText(model.justification?.tool?.reason)||'未保存本案的工具选用理由，待补；算子名称、通用原理与执行记录不能代替作者的选用依据。';
  if(model.toolChoice.status==='bypassed')this.toolReason+=model.op==='segment.otsu'?' 执行记录：输入已有严格 0／255 标记，直接沿用；没有执行 Otsu 阈值搜寻，127 仅作标记分隔。':' 执行记录：输入已提供灰阶／二值强度，本步沿用并量化；没有重新套用 RGB 公式。';
  this.descriptors=model.figures.map(f=>({...f,note:f.kind==='input-output'?`${this.toolReason} ${model.toolChoice.comparison?.performed?'比较范围以保存记录为准。':'未比较其他算法族，不能称为最优。'}`:f.kind==='boundary'?boundaryNames[f.data.boundary.code]||limitationNames[f.data.boundary.message]||f.note:f.note}));
  this.descriptors.push({id:'teaching-method',kind:'teaching',title:'工具说明 · 教学示意',note:'教学示意，非本图实算或工具优劣比较；实际结果请切回保存的证据图。',metrics:[],evidenceRefs:[]});
  const actual=this.descriptors.filter(f=>f.kind!=='teaching'),parameters=model.parameterChoices.map(p=>({...p,id:p.name,label:p.method==='binary-input-pass-through'?'二值分隔标记':p.label,value:p.value,nodeBypassed:model.toolChoice.status==='bypassed',sweepAvailable:actual.some(f=>f.kind==='gear-sweep'&&f.parameterNames?.includes(p.name)),authorReason:records(model.justification?.parameters).find(row=>row?.name===p.name)?.reason,authorRequired:Object.hasOwn(definition?.parameterSchema?.properties||{},p.name),origin:'recipe_setting',reason:parameterReason(p),figureId:actual.find(f=>f.parameterNames?.includes(p.name))?.id}));
  const figures=this.descriptors.map(f=>({id:f.id,title:f.title,kind:'trace',render:()=>this.renderDescriptor(f)}));
  return {schema:'agentcv-tool-explanation-1',toolId:mappedTool(model.op),name:model.title,status:['CURRENT','DIAGNOSTIC'].includes(model.status)?'CURRENT':model.status,binding:{imageId:m.image?.id,inputSha256:m.image?.sha256,pipelineId:m.plan?.id,pipelineRevision:m.plan?.revision,recipeRevision:m.plan?.revision,nodeId:m.selected?.id,runId:m.current?m.result?.runId:null},choice:{goal:m.plan?.goal||definition?.title,source:decisionSourceLabel(model.toolChoice.setBy||model.toolChoice.source),need:this.toolReason,output:'本次保存的图像、候选与判定',assumption:model.toolChoice.comparison?.performed?'比较范围以保存记录为准。':'未比较其他算法族。'},parameters,figures,metrics:[],limits:model.boundaries.map(b=>boundaryNames[b.code]||b.message)};
 }
 renderDescriptor(f){return renderPipelineDecisionFigure(f,this.environment,this.state.comparisonIndex||0,this.state)}
 activeDescriptor(){
  if(this.teaching)return this.descriptors.find(f=>f.id==='teaching-method');
  if(this.section==='parameters'){const p=this.report.parameters.find(p=>p.id===this.parameterId)||this.report.parameters[0],available=this.parameterFigures(p);return available.find(f=>f.id===this.state.parameterFigureId)||available.find(f=>f.id===p?.figureId)||{id:'parameter-evidence-missing-'+(p?.id||'all'),kind:'empty',title:p?`${p.label} · 图像依据待补`:'参数选用依据待补',note:'未保存与这个参数对应的实算图或比较；不以其他工具图代替。可查看已保存的数值与来源，尚不能判定最佳值。',evidenceRefs:[],metrics:[]}}
  const eligible=this.sectionFigures();return eligible.find(f=>f.id===this.figureId)||eligible[0]||{id:'boundary-evidence-missing',kind:'empty',title:'适用边界依据待补',note:'尚未保存本节点的品质闸值或适用限制；没有验证资料不能宣称适用范围或稳定性。',evidenceRefs:[],metrics:[]};
 }
 sectionFigures(){return this.section==='limits'?this.descriptors.filter(f=>f.boundary).sort((a,b)=>Number(b.kind==='gates')-Number(a.kind==='gates')):this.descriptors.filter(f=>!f.boundary&&!['teaching','gear-sweep','gear-comparisons'].includes(f.kind))}
 parameterFigures(parameter){return this.descriptors.filter(f=>f.kind!=='teaching'&&f.parameterNames?.includes(parameter?.name))}
 sectionReadiness(section){
  const key=section==='limits'?'boundaries':section,authored=this.model.justification,audit=this.model.deliveryAudit?.sections?.[key],missing=[];
  // A delivery audit checks public author claims and internal derived items
  // separately. Never demand a human rationale for an internal runtime field.
  if(audit?.status==='COMPLETE'&&this.workbenchModel.current&&['CURRENT','DIAGNOSTIC'].includes(this.model.status)){
   const rows=records(audit.rows),rejected=rows.filter(row=>row.observedStatus==='FAIL'),pending=rows.filter(row=>row.status==='NOT_EVALUATED');
   if(rejected.length)return {status:'REJECTED',label:'本图有拒判',summary:`本图有拒判 · ${rejected.length} 项适用前提未通过`,details:rejected.map(row=>`${row.condition||'适用前提'}：拒判；处置 ${row.onFailure||'未记录'}`).join('；')};
   if(pending.length)return {status:'UNVERIFIED',label:'未全评估',summary:`证据已记录 · ${pending.length} 项尚未评估`,details:pending.map(row=>row.name||row.condition||`适用前提 ${(row.index??0)+1}`).join('；')+' 尚未完成实际评估，不能宣称本项全部通过。'};
   return {status:'RECORDED',label:'本图已核对',summary:'本图已核对 · 跨图适用性与稳定性未验证',details:'本次保存的型别证据已核对；这不等于跨图验证、最佳参数或数学稳定性证明。'};
  }
  if(key==='tool'){
   if(!savedText(authored?.tool?.reason))missing.push('本案工具选用理由');
   if(!records(authored?.tool?.expectedEvidence).length)missing.push('工具预期证据');
  }else if(key==='parameters'){
   const publicNames=Object.keys(OPERATOR_REGISTRY[this.model.op]?.parameterSchema?.properties||{}),authorParameters=records(authored?.parameters);
   if(!authorParameters.length&&publicNames.length)missing.push('本案公开参数来源与选用理由');
   else for(const name of publicNames){const parameter=this.report.parameters.find(p=>p.name===name),row=authorParameters.find(row=>row?.name===name),label=parameter?.label||name;if(!savedText(row?.reason))missing.push(`${label}的本案理由`);if(!row?.verification)missing.push(`${label}的核对方式`)}
  }else if(!records(authored?.boundaries).length)missing.push('本案适用前提与失效处置');
  else for(const [index,row]of authored.boundaries.entries()){if(!savedText(row?.condition))missing.push(`前提 ${index+1} 的条件`);if(!row?.check)missing.push(`前提 ${index+1} 的检查方式`);if(!row?.onFailure)missing.push(`前提 ${index+1} 的失效处置`)}
  for(const error of records(audit?.errors))missing.push(error.hint||error.message||error.path||error.code);
  if(audit?.status==='INCOMPLETE'&&!missing.length)missing.push('本项实算证据或核对结果');
  const unique=[...new Set(missing)];if(unique.length)return {status:'INCOMPLETE',label:'未补齐',summary:`未补齐 · 缺：${unique[0]}${unique.length>1?`等 ${unique.length} 项`:''}`,details:`未补齐：${unique.join('；')}`};
  if(!this.workbenchModel.current||!['CURRENT','DIAGNOSTIC'].includes(this.model.status))return {status:'UNVERIFIED',label:'未验证',summary:'未验证 · 本图尚无当次有效实算',details:'作者已提出说明；本图尚无当次有效实算或已失效，需重跑核对。'};
  return {status:'UNVERIFIED',label:'未验证',summary:audit?.status==='NOT_EVALUATED'?'未验证 · 本项实际证据尚未评估':'未验证 · 未保存本次交付核对记录',details:'作者已提出说明；目前没有完成本项实算证据核对，不宣称已交付、最佳值或稳定性。'};
 }
 renderSections(){
  const nav=this.dialog.querySelector('.explanation-sections');nav.replaceChildren();nav.setAttribute('aria-label','三项必填选择依据');for(const [id,label]of sections){const status=this.sectionReadiness(id),button=this.button(undefined,()=>{this.section=id;this.render()});button.dataset.explanationSection=id;button.dataset.deliveryStatus=status.status;button.classList.toggle('active',this.section===id);button.setAttribute('aria-pressed',String(this.section===id));button.title=`${label} · ${status.details}`;button.append(el('span',label),el('small',status.label,'decision-delivery-status'));nav.append(button)}
 }
 openFor(section,{parameterName,figureId}={}){
  this.buildReport();const descriptor=this.descriptors.find(f=>f.id===figureId);if(['gear-sweep','gear-comparisons'].includes(descriptor?.kind)){section='parameters';parameterName=parameterName||descriptor.parameterNames?.find(name=>this.model.parameterChoices.some(p=>p.name===name))}if(parameterName&&!this.model.parameterChoices.some(p=>p.name===parameterName))throw Error('本节点未保存这个参数：'+parameterName);
  this.teaching=false;this.reasonPage=0;this.requestedParameter=parameterName;super.open(mappedTool(this.model.op),{section:sectionIn(section),figureId,comparisonIndex:0,parameterFigureId:sectionIn(section)==='parameters'?figureId:null});this.requestedParameter=null;return this.snapshot();
 }
 render(){
  this.section=sectionIn(this.section);
  if(this.lastSection!==this.section){this.lastSection=this.section;this.teaching=false;this.showProvenance=false;this.reasonPage=0}
  super.render();if(this.requestedParameter)this.parameterId=this.requestedParameter;
  this.renderSections();
  const d=this.dialog,m=this.workbenchModel,p=this.section==='parameters'?this.report.parameters.find(p=>p.id===this.parameterId)||this.report.parameters[0]:null,context=d.querySelector('.explanation-context');
  if(p)this.parameterId=p.id;
  const lines=p?sourceLines(p):[],sourcePages=Math.max(1,Math.ceil(lines.length/4));this.state.sourcePage=Math.min(this.state.sourcePage||0,sourcePages-1);
  const descriptor=p&&this.showProvenance&&!this.teaching?{id:'parameter-source-'+p.name,kind:'parameter-source',title:p.label+' · 来源与推导公式',data:{parameter:p,setter:decisionSourceLabel(p.setBy),derivation:decisionSourceLabel(p.derivation?.source),lines:lines.slice(this.state.sourcePage*4,this.state.sourcePage*4+4)},note:parameterSummary(p),metrics:[],evidenceRefs:p.evidenceRefs||[]}:this.activeDescriptor();this.figureId=descriptor.id;this.current=this.renderDescriptor(descriptor);this.figure.innerHTML=this.current.svg;
  this.bindGearFigure(descriptor);
  const contextHeading=el('strong',p?`${p.label} = ${valueText(p.value)}${p.effectiveValue!=null?` → ${valueText(p.effectiveValue)}`:''}`:this.report.choice.goal);contextHeading.title=contextHeading.textContent;context.replaceChildren(contextHeading);
  const setter=p?p.setBy:this.model.toolChoice.setBy||this.model.toolChoice.source,derived=p?p.derivation?.source:this.model.toolChoice.selectionMethod==='explicit-plan'?'plan':this.model.toolChoice.source;
  const delivery=this.sectionReadiness(this.section),contextReason=el('small',`${delivery.summary}${p?' · '+parameterReason(p):''}`);contextReason.dataset.deliverySummary=this.section;contextReason.title=delivery.details+(p?'。 '+parameterSummary(p):'');context.append(el('span',`谁设置：${decisionSourceLabel(setter)}`,'explanation-origin'),el('span',`如何产生：${decisionSourceLabel(derived)}`,'explanation-origin'),contextReason);d.dataset.deliveryStatus=delivery.status;
  d.querySelector('.dialog-heading small').textContent=`${this.model.toolChoice.status==='bypassed'?'当次记录，沿用输入':stateNames[this.model.status]} · 方案 ${m.plan?.revision} · ${this.report.binding.runId?.slice(0,12)||'未取得当次 run'}`;
  const metrics=d.querySelector('.explanation-metrics');metrics.replaceChildren();for(const item of (this.current.facts.metrics||decisionFigureMetrics(descriptor,this.state.comparisonIndex||0)).slice(0,4)){const cell=el('span'),raw=`${valueText(item.value)} ${item.unit||''}`,display=Number.isFinite(item.value)?Number(item.value.toPrecision(7)):item.value,value=el('strong',`${valueText(display)} ${item.unit||''}`);value.title=raw;cell.append(el('small',item.label),value);metrics.append(cell)}
  const controls=d.querySelector('.explanation-controls');controls.replaceChildren();
  const items=this.section==='parameters'?this.report.parameters:this.sectionFigures();
  if(items.length){const id=p?.id||descriptor.id,index=Math.max(0,items.findIndex(f=>f.id===id)),select=el('select');select.setAttribute('aria-label',p?'选择要核对的参数':'选择证据图');for(const f of items){const option=el('option',f.label||f.title);option.value=f.id;select.append(option)}select.value=id;
   const change=next=>{this.teaching=false;this.reasonPage=0;this.state.sourcePage=0;this.state.comparisonIndex=0;this.state.sweepIndex=undefined;this.state.sweepGateIndex=0;this.state.parameterFigureId=null;if(this.section==='parameters')this.parameterId=next;else this.figureId=next;this.render()};select.onchange=()=>change(select.value);const previous=this.button(this.model.op==='shape.gear'?'前一步':'←',()=>change(items[index-1].id)),next=this.button(this.model.op==='shape.gear'?'后一步':'→',()=>change(items[index+1].id));previous.disabled=index<=0;next.disabled=index>=items.length-1;previous.dataset.evidenceStep='previous';next.dataset.evidenceStep='next';controls.append(previous,select,el('small',`${index+1}/${items.length}`),next);
  }
  if(p&&!this.showProvenance&&!this.teaching){const available=this.parameterFigures(p);if(available.length>1){const select=el('select');select.setAttribute('aria-label','选择参数依据图');for(const figure of available){const option=el('option',figure.title);option.value=figure.id;select.append(option)}select.value=descriptor.id;select.onchange=()=>{this.state.parameterFigureId=select.value;this.state.comparisonIndex=0;this.state.sweepIndex=undefined;this.reasonPage=0;this.render()};controls.append(select)}}
  if(p){const source=this.button(this.showProvenance?'回到实算图':'来源／推导公式',()=>{this.showProvenance=!this.showProvenance;this.teaching=false;this.render()});source.dataset.decisionSource='toggle';controls.append(source);if(this.showProvenance&&sourcePages>1){const prev=this.button('公式 ←',()=>{this.state.sourcePage--;this.render()}),next=this.button('公式 →',()=>{this.state.sourcePage++;this.render()});prev.disabled=this.state.sourcePage===0;next.disabled=this.state.sourcePage>=sourcePages-1;prev.dataset.sourcePage='previous';next.dataset.sourcePage='next';controls.append(prev,el('small',`${this.state.sourcePage+1}/${sourcePages}`),next)}}
  if(descriptor.kind==='gear-comparisons'){const variants=el('select');variants.setAttribute('aria-label','参数比较组');descriptor.data.comparisons.forEach((candidate,index)=>{const option=el('option',`${candidate.baseline?'基准':'局部比较 '+(index+1)} · ${candidate.count} 峰`);option.value=index;variants.append(option)});variants.value=String(this.state.comparisonIndex||0);variants.onchange=()=>{this.state.comparisonIndex=Number(variants.value);this.render()};controls.append(variants)}
  if(descriptor.kind==='gear-object'||descriptor.kind==='gear-sweep')this.gearControls(controls,descriptor);
  const caption=d.querySelector('.explanation-caption'),sectionReason=this.teaching?descriptor.note:p?parameterSummary(p):this.section==='tool'?`${this.toolReason} ${descriptor.note||''}`:descriptor.note,reason=`${delivery.status==='INCOMPLETE'?delivery.details+'。 ':''}${sectionReason||'未保存说明'}`,pages=String(reason).match(/.{1,125}/gs);this.reasonPage=Math.min(this.reasonPage||0,pages.length-1);caption.textContent=pages[this.reasonPage];caption.title=reason;
  if(pages.length>1){const prev=this.button('说明 ←',()=>{this.reasonPage--;this.render()}),next=this.button('说明 →',()=>{this.reasonPage++;this.render()});prev.disabled=this.reasonPage===0;next.disabled=this.reasonPage===pages.length-1;controls.append(prev,el('small',`${this.reasonPage+1}/${pages.length}`),next)}
  const footer=d.querySelector('footer'),source=footer.querySelector('small'),actions=footer.querySelector('.row');source.textContent=`${this.teaching?'教学示意，非本图实算':m.current?'本图已保存证据':'仅方案设置，尚无有效实算'} · ${m.image?.sha256?.slice(0,16)||'未取得指纹'} · ${this.model.op}`;
  actions.prepend(this.button('修改本步参数…',()=>{this.close();this.view.openDetails('parameters',p?.name)},'mini'));
  this.view.detailTab=sectionOut(this.section);this.view.activeEvidenceSection=sectionOut(this.section);this.view.activeEvidenceParameter=p?.id||null;d.dataset.section=sectionOut(this.section);d.dataset.parameter=p?.id||'';d.dataset.figureId=descriptor.id;
 }
 bindGearFigure(descriptor){
  const activate=(target)=>{if(target.dataset.gearTooth){this.state.selectedToothId=target.dataset.gearTooth;if(this.section!=='parameters')this.figureId='gear-tooth';this.render()}else if(target.dataset.gearSweep!==undefined){this.state.sweepIndex=Number(target.dataset.gearSweep);this.state.sweepGateIndex=0;this.render()}else if(target.dataset.gearGate!==undefined){this.state.sweepGateIndex=Number(target.dataset.gearGate);this.render()}else if(target.dataset.gearGap!==undefined){this.state.selectedGapIndex=Number(target.dataset.gearGap);this.figureId='gear-gaps';this.render()}};
  for(const target of this.figure.querySelectorAll('[data-gear-tooth],[data-gear-sweep],[data-gear-gap],[data-gear-gate]')){target.style.cursor='pointer';target.addEventListener('click',()=>activate(target));target.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();activate(target)}})}
 }
 moveTooth(delta){const data=this.activeDescriptor()?.data,peaks=data?.evidence?.peaks||[];if(!peaks.length)return;const index=Math.max(0,peaks.findIndex(p=>p.id===(this.state.selectedToothId||this.current?.facts.selectedToothId)));this.state.selectedToothId=peaks[(index+delta+peaks.length)%peaks.length].id;if(this.section!=='parameters')this.figureId='gear-tooth';this.render()}
 gearControls(controls,descriptor){
  if(descriptor.kind!=='gear-sweep'){const peaks=descriptor.data.evidence?.peaks||[],previous=this.button('上一齿',()=>this.moveTooth(-1)),next=this.button('下一齿',()=>this.moveTooth(1));previous.disabled=next.disabled=!peaks.length;previous.dataset.gearToothStep='previous';next.dataset.gearToothStep='next';const extent=el('select');extent.setAttribute('aria-label','原图检视范围');for(const [id,label]of [['workpiece','工件'],['full','全图']]){const option=el('option',label);option.value=id;extent.append(option)}extent.value=this.state.imageExtent||'workpiece';extent.onchange=()=>{this.state.imageExtent=extent.value;this.render()};controls.append(previous,next,extent);return}
  const selection=selectGearSweep(descriptor.data,this.state),candidates=descriptor.data.axis.candidates||[],select=el('select');select.setAttribute('aria-label','选择单轴已试值');for(const [index,row]of candidates.entries()){const option=el('option',`${valueText(row.value)} · ${row.count} 峰 · ${row.baseline?'原采用':row.status==='SUPPORTED'?'局部支持':'局部拒判'}`);option.value=index;select.append(option)}select.value=selection.index;select.onchange=()=>{this.state.sweepIndex=Number(select.value);this.state.sweepGateIndex=0;this.render()};controls.append(select);
  const failed=candidates.findIndex((row,index)=>index!==selection.index&&row.status==='REJECTED'),failure=this.button('看拒判实例',()=>{this.state.sweepIndex=failed;this.state.sweepGateIndex=0;this.render()});failure.disabled=failed<0;failure.dataset.gearFailure='next';controls.append(failure);
 }
 showTeaching(){this.teaching=true;this.render()}
 move(delta){const select=this.dialog.querySelector('.explanation-controls select');if(!select)return;const next=Math.max(0,Math.min(select.options.length-1,select.selectedIndex+delta));select.selectedIndex=next;select.dispatchEvent(new Event('change'))}
 snapshot(){if(!this.dialog.open)return null;if(!this.isBindingCurrent(this.report?.binding)){this.close();return null;}const facts=this.current?.facts||{},delivery=this.sectionReadiness(this.section),parameter=this.section==='parameters'?this.report.parameters.find(p=>p.id===this.parameterId):null;return {...this.report.binding,section:sectionOut(this.section),parameterName:this.section==='parameters'?this.parameterId:null,figureId:this.figureId,evidenceRefs:facts.evidenceRefs||[],metrics:facts.metrics||[],comparison:facts.candidate||null,selectedToothId:facts.selectedToothId||null,imageExtent:facts.imageExtent||null,selectedGapIndex:facts.selectedGapIndex??null,gapComparison:facts.gapComparison||null,sweepIndex:facts.sweepIndex??null,sweepValue:facts.sweepValue??null,sweepStatus:facts.sweepStatus||null,gate:facts.gate||null,centerGate:facts.centerGate||null,delivery:{status:delivery.status,summary:delivery.summary},authorReason:savedText(parameter?parameter.authorReason:this.section==='tool'?this.model.justification?.tool?.reason:null)||null,scope:facts.scope}}
 ask(){
  const m=this.view.getModel(),binding=this.report?.binding;if(!this.isBindingCurrent(binding)||!m.current||!m.output?.decision){this.view.onError?.('本图尚无当前保存的选择依据，请先试跑。');return}
  const snapshot=this.snapshot(),quote=this.current?.caption||this.model.title;if(!snapshot.evidenceRefs.length&&!this.teaching){this.view.onError?.('本图未保存这张图的实算依据，请重新试跑。');return}
  const reference={kind:'pipeline_evidence',toolId:this.model.op,toolName:this.model.title,quote,context:{imageId:m.image.id,inputSha256:m.image.sha256,runId:m.result.runId,pipelineId:m.plan.id,pipelineRevision:m.plan.revision,nodeId:m.selected.id,section:snapshot.section,parameterName:snapshot.parameterName,figureId:snapshot.figureId,evidenceRefs:snapshot.evidenceRefs,metrics:snapshot.metrics,comparison:snapshot.comparison,selectedToothId:snapshot.selectedToothId,imageExtent:snapshot.imageExtent,selectedGapIndex:snapshot.selectedGapIndex,gapComparison:snapshot.gapComparison,sweepIndex:snapshot.sweepIndex,sweepValue:snapshot.sweepValue,sweepStatus:snapshot.sweepStatus,gate:snapshot.gate,centerGate:snapshot.centerGate,delivery:snapshot.delivery,authorReason:snapshot.authorReason,scope:snapshot.scope}};
  this.close();this.view.onAsk?.({question:`请解释「${this.model.title}」的这张选择依据：${quote} 请区分谁设置、如何产生，以及本图尚未比较或未评估的条件。`,reference});
 }
}
