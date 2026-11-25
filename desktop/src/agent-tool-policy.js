/**
 * Declarative risk registry for the AgentCV host-tool contract.
 */
export const TOOL_RISK = Object.freeze({
  READ: 'read',
  DISPLAY: 'display',
  COMPUTE: 'compute',
  PROJECT_WRITE: 'project-write',
  ENVIRONMENT: 'environment',
  UNKNOWN: 'unknown',
});

const risks = Object.freeze({
  prepare_release: TOOL_RISK.PROJECT_WRITE,
  record_engineering_experience: TOOL_RISK.PROJECT_WRITE,
  search_engineering_experience: TOOL_RISK.READ,
  propose_project_understanding: TOOL_RISK.PROJECT_WRITE,
  bind_scheme_understanding: TOOL_RISK.READ,
  record_understanding_observation: TOOL_RISK.PROJECT_WRITE,
  install_algorithm_packages: TOOL_RISK.ENVIRONMENT,
  run_dataset_scheme: TOOL_RISK.COMPUTE,
  run_workpiece_scheme: TOOL_RISK.COMPUTE,
  run_acceptance_baseline: TOOL_RISK.COMPUTE,
  run_algorithm: TOOL_RISK.COMPUTE,
  set_purpose_scheme: TOOL_RISK.PROJECT_WRITE,
  adopt_purpose_scheme: TOOL_RISK.PROJECT_WRITE,
  reject_purpose_scheme: TOOL_RISK.PROJECT_WRITE,
  set_node_documentation: TOOL_RISK.PROJECT_WRITE,
  rename_flow_node: TOOL_RISK.PROJECT_WRITE,
  set_flow_node_disabled: TOOL_RISK.PROJECT_WRITE,
  apply_canvas_consultation: TOOL_RISK.PROJECT_WRITE,
  propose_project_acceptance: TOOL_RISK.PROJECT_WRITE,
  compare_acceptance_runs: TOOL_RISK.READ,
  annotate_visual_board: TOOL_RISK.PROJECT_WRITE,
  select_image: TOOL_RISK.DISPLAY,
  write_skill: TOOL_RISK.ENVIRONMENT,
});

const displayTools = new Set(['show_visual_image']);

export function toolRisk(name) {
  if (risks[name]) return risks[name];
  if (displayTools.has(name)) return TOOL_RISK.DISPLAY;
  if (/^(get_|read_|validate_)/.test(name)) return TOOL_RISK.READ;
  return TOOL_RISK.UNKNOWN;
}

export function toolPolicy(name, _args = {}) {
  const risk = toolRisk(name);
  const humanDecision = name === 'adopt_purpose_scheme';
  const requiresHumanApproval = risk === TOOL_RISK.UNKNOWN
    || risk === TOOL_RISK.ENVIRONMENT
    || humanDecision;
  return Object.freeze({
    name,
    risk,
    requiresHumanApproval,
    humanDecision,
    approvalReason: requiresHumanApproval
      ? (risk === TOOL_RISK.UNKNOWN
        ? '这个工具尚未完成风险注册，宿主先阻止其执行，需由人明确批准。'
        : risk === TOOL_RISK.ENVIRONMENT
        ? '这会修改项目执行环境或安装依赖。'
        : '这会采用候选方案并替换当前正式方案，需由人确认。')
      : '',
  });
}
