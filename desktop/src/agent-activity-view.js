// ACP tool-call activity is rendered as a readable transcript instead of a
// wall of opaque system log lines.  The data comes from the open ACP event
// stream; this module only maps stable activity fields to native details UI.
const labels={
 get_context:'读取目前项目上下文',get_visual_context:'读取画板与图像关系',get_canvas_project_context:'读取画板结构',
 get_algorithm_context:'核对算法输入',get_purpose_scheme:'读取目前方案',compile_scheme:'编译方案',
 set_purpose_scheme:'更新方案',set_node_documentation:'更新节点文档',rename_flow_node:'更新流程节点名称',set_flow_node_disabled:'切换节点测试屏蔽状态',run_algorithm:'执行算法',
 run_workpiece_scheme:'执行目前工件',run_dataset_scheme:'建立图像源背景任务',get_agent_job:'读取背景任务',get_dataset_execution:'读取执行结果',
 get_algorithm_run:'读取算法结果',show_algorithm_run:'展示算法结果',get_visual_image:'读取指定图像',
 show_visual_image:'展示指定图像',add_visual_image:'加入画板图像',save_visual_asset:'保存讨论资产',
 get_geometry_tools:'读取几何工具',tune_geometry_tool:'调整几何工具',get_project_acceptance:'读取验收条件',
 run_acceptance_baseline:'执行验收回归',compare_acceptance_runs:'比较回归结果',install_algorithm_packages:'安装算法依赖'
};
const copy=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
const text=value=>typeof value==='string'?value:'';
const pretty=value=>{try{return JSON.stringify(value,null,2)}catch{return String(value)}};
export function agentActivityLabel(tool){return labels[tool]||tool||'Agent 操作';}
export function renderAgentActivity(message,{document:doc=globalThis.document,compact=false}={}){
 const activity=message?.agentActivity;if(!activity||!doc)return null;
 const details=doc.createElement('details');details.className='agent-activity-card';details.open=activity.status==='running'&&!compact;
 details.dataset.status=activity.status||'done';details.dataset.tool=activity.tool||'';
 const summary=doc.createElement('summary');summary.className='agent-activity-summary';
 const marker=doc.createElement('span');marker.className='agent-activity-marker';marker.setAttribute('aria-hidden','true');marker.textContent=activity.status==='running'?'⟳':activity.status==='error'?'!':'✓';
 const title=doc.createElement('strong');title.textContent=agentActivityLabel(activity.tool);
 const status=doc.createElement('span');status.className='agent-activity-status';status.textContent=activity.status==='running'?'进行中':activity.status==='error'?'失败':'完成';
 const time=doc.createElement('span');time.className='agent-activity-time';time.textContent=Number.isFinite(activity.elapsedMs)?`${Math.round(activity.elapsedMs)} ms`:'';
 summary.append(marker,title,status,time);details.append(summary);
 const body=doc.createElement('div');body.className='agent-activity-body';
 if(text(activity.intent)){const p=doc.createElement('p');p.className='agent-activity-intent';p.textContent=activity.intent;body.append(p)}
 if(activity.args!==undefined){const section=doc.createElement('section');section.className='agent-activity-section';const h=doc.createElement('small');h.textContent='输入摘要';const pre=doc.createElement('pre');pre.textContent=pretty(copy(activity.args));section.append(h,pre);body.append(section)}
 if(activity.result!==undefined){const section=doc.createElement('section');section.className='agent-activity-section';const h=doc.createElement('small');h.textContent=activity.status==='error'?'错误摘要':'结果摘要';const pre=doc.createElement('pre');pre.textContent=pretty(copy(activity.result));section.append(h,pre);body.append(section)}
 if(text(activity.next)){const p=doc.createElement('p');p.className='agent-activity-next';p.textContent=`下一步：${activity.next}`;body.append(p)}
 details.append(body);return details;
}
