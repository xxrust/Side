export const AGENT_ROLES=Object.freeze({
 ontology:Object.freeze({
  id:'ontology',
  label:'本体顾问',
  shortLabel:'本体',
  nickname:'十本道',
  tagline:'只管共同理解、对象定义、缺陷分类与待咨询',
  handoffLabel:'把共识规格交给算法工程师 →',
  accent:'teal'
 }),
 algorithm:Object.freeze({
  id:'algorithm',
  label:'算法工程师',
  shortLabel:'算法',
  nickname:'蒜你狠',
  tagline:'专责流程图、Python／Rust 实算、调参与回归验证',
  handoffLabel:'← 回到本体顾问理清定义',
  accent:'cobalt'
 })
});

const ONTOLOGY_TOOLS=new Set([
 'get_project_understanding','propose_project_understanding','bind_scheme_understanding',
 'get_understanding_observations','record_understanding_observation',
 'get_canvas_consultations','apply_canvas_consultation','rebind_canvas_card','add_canvas_card',
 'get_project_acceptance','propose_project_acceptance','compare_acceptance_runs',
 'set_workpiece_info','add_part','set_target_note','add_relation','propose_label','propose_check',
 'get_purpose_scheme','get_purpose_scheme_capabilities','set_node_documentation','rename_flow_node',
 'get_context','get_dataset_images','get_dataset_execution','get_inspection_unit','get_project_resources',
 'get_algorithm_run','get_pipeline_evidence','get_release_status','read_reference','select_image',
 'get_visual_context','get_visual_image','show_visual_image','add_visual_image',
 'annotate_visual_board','connect_visual_images','get_canvas_project_context',
 'get_canvas_layers','reference_canvas_layer','set_canvas_layer_visibility',
 'add_canvas_image_label','create_linked_canvas_board','get_canvas_artifact_groups','get_canvas_image_mode',
 'search_visual_assets','get_visual_asset','show_visual_asset','save_visual_asset',
 'get_engineering_experience','search_engineering_experience','read_engineering_experience'
]);

const ALGORITHM_EXCLUDED_TOOLS=new Set([
 'propose_project_understanding',
 'record_understanding_observation',
 'propose_project_acceptance',
 'apply_canvas_consultation',
 'propose_label',
 'propose_check'
]);

export function normalizeAgentRole(role){
 return role==='ontology'||role==='algorithm'?role:'all';
}

export function roleDescriptor(role){
 return AGENT_ROLES[normalizeAgentRole(role)]||null;
}

export function isToolAllowedForRole(role,toolName){
 const normalized=normalizeAgentRole(role);
 if(normalized==='all')return true;
 if(normalized==='ontology')return ONTOLOGY_TOOLS.has(toolName);
 return !ALGORITHM_EXCLUDED_TOOLS.has(toolName);
}

export function filterToolsForRole(role,tools=[]){
 const normalized=normalizeAgentRole(role);
 if(normalized==='all')return tools;
 return tools.filter(tool=>{
  const name=tool?.function?.name||tool?.name;
  return isToolAllowedForRole(normalized,name);
 });
}

export function rolePromptSection(role){
 const normalized=normalizeAgentRole(role);
 if(normalized==='ontology'){
  return [
   '目前身份：AgentCV「本体顾问（十本道）」—— 专责管理项目本体（共同理解）、对象关系、缺陷含义、待咨询确认与验收标准。',
   '权责边界：',
   '1. 你拥有完整权限读取原图与实算结果，并通过 propose_project_understanding、record_understanding_observation、apply_canvas_consultation 与人对齐「到底要检什么、哪里算不良、哪些仍属假设或未决」。',
   '2. 你不撰写或调优算法代码，也不擅自替代「算法工程师」编译或取代正式算法方案；需要实现或调参时，请整理清「已定目标、对象关系、类别与门槛依据、尚未解决项目」，建议人类点「把共识规格交给算法工程师」接手。',
   '3. 严格区分「人类已确认」与「目前的假设／未解决」；不得代人确认草案。'
  ].join('\n');
 }
 if(normalized==='algorithm'){
  return [
   '目前身份：AgentCV「算法工程师（蒜你狠）」—— 专责依据已定案本体设计算子流程、编写算法代码、满足单件耗时要求并完成全图集回归。',
   '权责边界：',
   '1. 开始修改或开发前，必须先以 get_project_understanding 与 get_project_acceptance 读取「本体顾问」与人类对齐的对象、缺陷分类与公差／节拍契约。',
   '2. 本体语义与人工真值由本体顾问与人类共同维护，你不改写共同理解草案，也不能擅自改掉人类确认的分类含义；若发现语义缺失或边界不清，先在结论中标出待本体理清处（建议切回本体顾问对齐），开发试验数值明确标为开发假设。',
   '3. 以 run_algorithm（draft 探测后转 scheme）、bind_scheme_understanding、validate_purpose_scheme、set_purpose_scheme 与 run_dataset_scheme 完成「修改 → 编译 → 实跑比较回归」闭环。'
  ].join('\n');
 }
 return '';
}
