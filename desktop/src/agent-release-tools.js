import {releaseContext,releaseReadiness,prepareRelease} from './release-lifecycle.js';
import {invoke} from '@tauri-apps/api/core';
export const releaseToolNames=new Set(['get_project_resources','get_release_status','prepare_release']);
export async function executeReleaseTool(agent,name,args){
 if(name==='get_project_resources')return {items:(agent.p.data.resourceAssets||[]).map(({id,name,mime,sha256,size})=>({id,name,mime,sha256,size})),read:'execution.resourceInputs={slot:{sha256,size,name}}; Python resources[slot] 提供核对的Path，不向程序传任意原件路径。'};
 const environment=await (agent.ui.algorithmEnvironment?agent.ui.algorithmEnvironment():invoke('cv_runtime_info'));
 if(name==='get_release_status')return {workspace:releaseContext(agent.p),readiness:releaseReadiness(agent.p,{executionId:args.execution_id,environment})};
 if(name==='prepare_release'){const candidate=prepareRelease(agent.p,{name:args.name,executionId:args.execution_id,environment});agent.ui.refresh();return {candidate,status:'PENDING_REVIEW',next:'请人类在发布与运行面板核对并发布；这不是现场验收或外部部署。'};}
 throw Error('未知发布工具：'+name);
}
