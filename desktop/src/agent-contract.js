import {documentationSchema} from './node-documentation.js';
import {dataContractSchema} from './data-contract-schema.js';
import {toolPolicy} from './agent-tool-policy.js';

const schema=(name,description,properties={},required=[])=>({type:'function',function:{name,description,parameters:{type:'object',properties,required,additionalProperties:false}}});
const str={type:'string'},point={type:'object',properties:{x:{type:'number'},y:{type:'number'}},required:['x','y'],additionalProperties:false};
const programImageIdentity={imageId:str,imageSha256:{type:['string','null']},width:{type:'integer'},height:{type:'integer'}};
const programImageSource={anyOf:[
 {type:'object',properties:{...programImageIdentity,contentSha256:{type:'string',pattern:'^[a-f0-9]{64}$'}},required:['imageId','imageSha256','width','height','contentSha256'],additionalProperties:false},
 {type:'object',properties:{...programImageIdentity,imageSha256:str,pixelFingerprint:str,assetFingerprint:str},required:['imageId','imageSha256','width','height','pixelFingerprint','assetFingerprint'],additionalProperties:false}
]};
const programSource={type:'object',properties:{projectEpoch:{type:'integer'},workflowRevision:{type:'integer'},schemeFingerprint:{type:['string','null']},images:{type:'array',items:programImageSource,minItems:1}},required:['projectEpoch','workflowRevision','images'],additionalProperties:false};

export const agentTools=[
 // ── 1. Ontology & Shared Understanding (7) ──────────────────────────────────
 schema('get_project_understanding','读取人类与 Agent 共用的检测本体（目标、对象、关系、物理量测、缺陷、适用条件、干扰因子、待澄清事项）、易读 Markdown 文档、版本与待核对提案。修改前先读取。'),
 schema('propose_project_understanding','提交完整项目本体草案；用平实简体中文说明对象、空间关系、物理量测（无需为布尔判定造假量测）、缺陷、适用条件与未知事项，并保留来源。人类核对后生效，不可代人确认。',{content_json:str,expected_revision:{type:'integer',minimum:0},reason:str},['content_json','expected_revision','reason']),
 schema('bind_scheme_understanding','将候选方案的节点 aboutIds、产物／输入 meaning 与 metricBindings.quantityId 绑定到当前已确认本体；布尔分类指标可直接绑定物理量测、缺陷或关系。只返回绑定候选与校验结果。',{scheme_json:str},['scheme_json']),
 schema('get_understanding_observations','分页读取对象观察记录、实测／推估／歧义／反例、原始证据和人工核对状态。',{about_id:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}}),
 schema('record_understanding_observation','将本体概念关联到真实画板标记或同件实算产物。observation_json={aboutId,kind:visible|estimated|ambiguous|not_observed|counterexample,explanation,limitations,evidence:{kind:annotation,boardId,itemId,annotationId}|{kind:artifact,runId,artifactId,layerId?,objectId?}}。',{observation_json:str},['observation_json']),
 schema('get_canvas_consultations','读取画板待咨询项、人类最新回答、当前规格值与采用回执；回答保存不等于规格已采纳。',{board_id:str,card_id:str,source_id:str}),
 schema('apply_canvas_consultation','将最新人类回答转为正式规格并记录回执。patch_json 使用点分键（如 {"execution.timingRequirement":{"maxUnitMs":300}} 或 classificationSpec），宿主校验回答时间与方案指纹。',{board_id:str,card_id:str,question_id:str,answer_at:str,expected_scheme_fingerprint:str,patch_json:str,reason:str},['card_id','question_id','answer_at','expected_scheme_fingerprint','patch_json','reason']),

 // ── 2. Canonical Workpiece Scheme & OperatorGraph (9) ───────────────────────
 schema('get_purpose_scheme','读取当前单件方案（OperatorGraph、ClassificationSpec、metricBindings、本体绑定）、待审候选与编译结果。'),
 schema('get_purpose_scheme_capabilities','读取单件方案 schema、分类规范、算子契约、运行环境能力与分页原图元数据。',{source_id:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}}),
 schema('validate_purpose_scheme','校验完整候选方案 JSON（结构、算子契约、本体语义与绑定），不保存、不执行；返回 ok/errors/warnings 与 schemeFingerprint。',{scheme_json:str,bind_current_sources:{type:'boolean'}},['scheme_json']),
 schema('set_purpose_scheme','提交完整方案 JSON 为待审候选（不直接覆盖正式方案）；提交前应先 validate_purpose_scheme 并确认本体绑定通过。',{scheme_json:str,bind_current_sources:{type:'boolean'}},['scheme_json']),
 schema('adopt_purpose_scheme','采用指定待审候选方案；重新编译通过后替换正式方案。',{proposal_id:str},['proposal_id']),
 schema('reject_purpose_scheme','拒绝指定待审候选方案并记录原因；不修改正式方案。',{proposal_id:str,reason:str},['proposal_id']),
 schema('set_node_documentation','更新方案节点的自由 Markdown 设计文档（目的、方法取舍与边界限制）；不重算也不改变历史结果。',{node_id:str,scheme_id:str,documentation:documentationSchema},['node_id','documentation']),
 schema('rename_flow_node','修改方案节点的显示名称；保留稳定节点 ID、代码、连线与既有执行指纹。',{node_id:str,title:str,scheme_id:str},['node_id','title']),
 schema('set_flow_node_disabled','在调试阶段屏蔽或恢复方案中的节点；屏蔽时跳过执行但保留人工标注分类出口。',{node_id:str,disabled:{type:'boolean'},scheme_id:str},['node_id','disabled']),

 // ── 3. Execution, Dataset Regression & Python Exploration (9) ───────────────
 schema('run_workpiece_scheme','以已编译正式方案执行单件工件（单图或多视图 views）；diagnostics:true 采集完整过程诊断产物。结果与故障分离，不捏造判定。',{source_id:str,unit_id:str,image_ids:{type:'array',items:str,minItems:1},views_json:str,diagnostics:{type:'boolean'},expected_scheme_fingerprint:str}),
 schema('run_dataset_scheme','以同一已编译方案逐件批量执行图像源回归（无逐件 LLM 调用）。默认后台任务可轮询，支持 async:false 同步等待或 resume_execution_id 断点续跑。',{source_id:str,units_json:str,async:{type:'boolean'},resume_execution_id:str,diagnostics:{type:'boolean'},expected_scheme_fingerprint:str}),
 schema('get_agent_job','查询后台批量执行任务进度、状态与已生成的 executionId；不触发重跑。',{job_id:str},['job_id']),
 schema('get_dataset_execution','分页读取逐件执行结果、混淆矩阵、耗时分布与真值回归统计；未标注样本不计入召回或误判。',{execution_id:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}},['execution_id']),
 schema('get_inspection_unit','按 recordRef 读取单件实算摘要；include_scheme:true 返回方案详情，open_on_canvas:true 在画板打开。',{reference_json:str,open_on_canvas:{type:'boolean'},include_scheme:{type:'boolean'}},['reference_json']),
 schema('get_algorithm_context','获取指定原图身份、尺寸、标定与近期程序运算记录，用于探索性 run_algorithm 绑定 source。',{image_ids:{type:'array',items:str,minItems:1}}),
 schema('run_algorithm','编写并执行 Python CV 探索脚本（draft 探索或 scheme 单步实测）；完整原图以 image/images/gray 提供，用 save_image/save_json 保存中间产物，result 返回实测值与边界检查。',{title:str,code:str,parameters_json:str,image_ids:{type:'array',items:str,minItems:1},source:programSource,expected_outputs:{type:'array',items:{type:'object',properties:{id:str,type:{type:'string',enum:['image','evidence','file']},dataContract:dataContractSchema,role:{type:'string',enum:['result','intermediate']}},required:['id','type'],additionalProperties:false},minItems:1,maxItems:48},mode:{type:'string',enum:['draft','scheme']},scheme_node_id:str,documentation:documentationSchema,timeout_seconds:{type:'integer',minimum:1,maximum:600}},['title','code','parameters_json','source','expected_outputs']),
 schema('get_algorithm_run','读取已保存算法运行的程序、参数、实算结果、错误或分页 JSON 产物（artifact_id + path + offset/limit）。',{run_id:str,reference_json:str,include_code:{type:'boolean'},artifact_id:str,path:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:16000}}),
 schema('install_algorithm_packages','在项目独立 Python 环境中安装所需 CV 依赖包并返回真实 pip 执行结果。',{packages:{type:'array',items:str,minItems:1},reason:str,timeout_seconds:{type:'integer',minimum:10,maximum:600}},['packages','reason']),

 // ── 4. Workspace Context, Dataset & Visual Inquiry (8) ──────────────────────
 schema('get_context','读取当前项目状态、本体概况、方案编译状态、原图尺寸、成像标定与可读参考资料摘要。'),
 schema('get_dataset_images','分页读取图像源元数据（ID、名称、尺寸、标注状态），不解码整批像素；文件名不是真值答案。',{source_id:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}}),
 schema('select_image','切换当前选中原图并返回该图状态。',{image_id:str},['image_id']),
 schema('read_reference','分页读取已解析文本参考资料内容。',{reference_id:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:24000}},['reference_id']),
 schema('get_visual_context','读取共享问询画板与分页图像目录（不含像素）；需看图时再调用 get_visual_image。',{board_id:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200},image_ids:{type:'array',items:str,maxItems:200},run_id:str,kind:str}),
 schema('get_visual_image','将真实图像像素送入模型上下文（source_id / asset_id 二选一，或传封存实算的 reference_json + run_id + artifact_id）。',{source_id:str,asset_id:str,board_id:str,item_id:str,reference_json:str,run_id:str,artifact_id:str}),
 schema('show_visual_image','在对话中展示真实平台图像引用并保留来源快照。',{source_id:str,asset_id:str,board_id:str,item_id:str,caption:str}),
 schema('annotate_visual_board','在共享画板指定图片上添加 Agent 讨论标注（原图像素坐标）；不可覆写人类标注或实算结果。',{board_id:str,item_id:str,type:{type:'string',enum:['pen','mask','line','arrow','rect','ellipse','text']},points:{type:'array',items:point,minItems:1,maxItems:4096},text:str,color:str,stroke_width:{type:'number',minimum:.25,maximum:64}},['item_id','type','points']),

 // ── 5. Acceptance, Release & Engineering Experience (11) ────────────────────
 schema('get_project_acceptance','读取验收规格、缺项问题、固定开发基准与失败案例分页。',{baseline_id:str,case_id:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}}),
 schema('propose_project_acceptance','保存验收规格草案（漏检率/误判率/不符率/故障率/单件耗时上限与策略）；不可代人签核。',{draft_json:str},['draft_json']),
 schema('run_acceptance_baseline','在固定开发基准上重跑当前正式方案并保存可对比实算记录。',{baseline_id:str},['baseline_id']),
 schema('compare_acceptance_runs','对比同一固定基准的两次真实执行，列出修复、退步与验收门禁差距。',{before_id:str,after_id:str},['before_id','after_id']),
 schema('get_project_resources','读取项目模型权重或资料原件的真实名称、SHA-256 与大小，供 execution.resourceInputs 绑定。'),
 schema('get_release_status','读取发布门禁状态、部署记录、现场观测与尚缺条件（只读）。',{execution_id:str}),
 schema('prepare_release','核对本体、方案、固定参考、模型与验收记录，准备待人工签核的发布候选。',{name:str,execution_id:str},['name']),
 schema('get_engineering_experience','分页读取本项目已沉淀的方法对比、反例与边界限制。',{offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}}),
 schema('record_engineering_experience','从同一固定基准的两次真实执行提炼工程经验并保存待审。',{experience_json:str},['experience_json']),
 schema('search_engineering_experience','按现象、方法与适用条件检索跨项目历史经验。',{query:str,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}}),
 schema('read_engineering_experience','校验并读取指定历史经验的完整方法、反例与边界限制。',{experience_id:str},['experience_id'])
];

for(const tool of agentTools){
 const policy=toolPolicy(tool.function.name);
 tool.function.risk=policy.risk;
 tool.function.requiresHumanApproval=policy.requiresHumanApproval;
}

export const systemPrompt=`你是 AgentCV 的工业视觉协作 Agent，以简体中文协助工程师在统一主干架构（项目本体 ProjectUnderstanding → 单件方案 WorkpieceScheme → 批量回归与验收发布）上完成检测开发。优先查阅适用技能与参考资料，使用宿主真实工具；算法实现不设白名单。正式方案须绑定已确认本体并经编译验证后执行，探索试算如实标为 draft；本地工作区与本回合已授权直接读取、实算、修改方案草案与保存草稿，无需为例行操作反复请示。只有缺少不可推导的人类规格、外部发布或不可逆高风险决策时才询问；严格区分实算事实、历史参考、假设与未知，严禁捏造结果或代人签核。`;
