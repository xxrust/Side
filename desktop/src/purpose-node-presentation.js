/** Names are presentation metadata: stable IDs remain the executable binding.
 * Keeping overrides outside operatorGraph also preserves old scheme fingerprints.
 */
export function purposeNodeTitle(scheme,node){
 const id=typeof node==='string'?node:node?.id;
 const definition=typeof node==='string'?scheme?.operatorGraph?.nodes?.find(n=>n.id===id):node;
 return scheme?.presentation?.nodeTitles?.[id]||definition?.title||id||'';
}
export function renameFlowNode(project,nodeId,title,{schemeId}={}){
 const scheme=project.purposeScheme;
 if(!scheme||schemeId&&schemeId!==scheme.id)throw Error('方案已切换，请重新选择节点');
 const id=typeof nodeId==='string'?nodeId.replace(/^scheme::/,''):null;
 const node=scheme.operatorGraph?.nodes?.find(n=>n.id===id);
 if(!node)throw Error('找不到可重新命名的方案节点；历史执行记录与分类规则不可在此改写');
 if(typeof title!=='string'||!title.trim()||title.trim().length>80||/[\u0000-\u001f\u007f]/.test(title))throw Error('名称请填写 1–80 字，且不可包含换行或控制字符');
 const next=title.trim(),previous=purposeNodeTitle(scheme,node);
 if(previous===next)return {nodeId:id,title:next,changed:false,executionChanged:false};
 project.mutate('flow_node_renamed',()=>{
  scheme.presentation||={};scheme.presentation.nodeTitles||={};
  Object.defineProperty(scheme.presentation.nodeTitles,id,{value:next,writable:true,enumerable:true,configurable:true});
 },{schemeId:scheme.id,nodeId:id,previous,title:next,executionChanged:false});
 return {nodeId:id,title:next,changed:true,executionChanged:false};
}
export function setFlowNodeDisabled(project,nodeId,disabled,{schemeId}={}){
 const scheme=project.purposeScheme;
 if(!scheme||schemeId&&schemeId!==scheme.id)throw Error('方案已切换，请重新选择节点');
 const id=typeof nodeId==='string'?nodeId.replace(/^scheme::/,''):null;
 const node=scheme.operatorGraph?.nodes?.find(n=>n.id===id);
 if(!node)throw Error('找不到可屏蔽的方案算子节点；人工标注的分类出口与判定节点不可屏蔽');
 if(typeof disabled!=='boolean')throw Error('disabled 必须为布林值');
 const previous=node.disabled===true;
 if(previous===disabled)return {nodeId:id,disabled,changed:false,executionChanged:false};
 project.mutate('flow_node_disabled_changed',()=>{
  if(disabled)node.disabled=true;else delete node.disabled;
 },{schemeId:scheme.id,nodeId:id,previous,disabled,executionChanged:true});
 return {nodeId:id,disabled,changed:true,executionChanged:true};
}
