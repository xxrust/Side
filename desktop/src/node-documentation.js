// Documentation explains design decisions. It is not execution data or a gate.
export const documentationSchema={type:'string',maxLength:64000,description:'自由 Markdown 节点文章：从检测实体、缺陷或关系的本质出发，把特征定位、身份依据、数值量测与实际判定讲清楚。按需配可追溯实测图及自包含 HTML/SVG 原理图解，区分实测、推估与示意；无固定栏目，不虚构试验。'};
export function validateNodeDocumentation(value){
 if(value!==undefined&&(typeof value!=='string'||value.length>64000))throw Error('节点文档需为文字，最多 64000 字');
 return value;
}
export function nodeDocumentation(node){
 if(typeof node?.documentation==='string')return {text:node.documentation,legacy:false};
 const j=node?.justification||node?.rationale,paragraphs=[];
 if(j?.tool?.reason)paragraphs.push(j.tool.reason);
 for(const row of Array.isArray(j?.parameters)?j.parameters:[]){
  paragraphs.push([row.name,row.reason,row.source?'来源：'+row.source:null].filter(Boolean).join('。'));
 }
 if(node?.explanationParameterNotes)paragraphs.push(node.explanationParameterNotes);
 for(const row of Array.isArray(j?.boundaries)?j.boundaries:[]){
  paragraphs.push([row.condition,row.onFailure?'不成立时：'+row.onFailure:null].filter(Boolean).join('。'));
 }
 if(node?.explanationEvidenceGap)paragraphs.push('历史记录缺口：'+node.explanationEvidenceGap);
 return {text:paragraphs.filter(Boolean).join('\n\n'),legacy:paragraphs.length>0};
}
// These observations identify drafts for editorial review. Design correctness needs
// comparison with the operator and its evidence, outside the inspection hot path.
export function reviewNodeDocumentation(scheme, nodeId) {
 const nodes = scheme?.operatorGraph?.nodes || [];
 const selected = nodeId === undefined ? nodes : nodes.filter(node => node.id === nodeId);
 if (nodeId !== undefined && !selected.length) throw Error('找不到目前方案的节点');
 return selected.map(node => {
  const documentation = node.documentation?.trim() || '';
  const normalize = value => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
  const summaryFields = [node.title, node.description, node.justification?.tool?.reason, node.rationale?.tool?.reason];
  const finding = !documentation ? 'missing_documentation' :
   summaryFields.some(value => normalize(value) === normalize(documentation)) ? 'duplicates_summary' : null;
  const review = {nodeId:node.id, title:node.title, finding};
  if (nodeId === undefined) return review;
  return {...review, documentation:nodeDocumentation(node).text, code:node.code,
   nativePlan:node.nativePlan, parameters:node.parameters, inputs:node.inputs, outputs:node.expected_outputs};
 });
}

export function setNodeDocumentation(project,nodeId,documentation,{schemeId}={}){
 validateNodeDocumentation(documentation);
 if(typeof documentation!=='string')throw Error('请提供节点文档');
 const scheme=project.purposeScheme||project.data?.purposeScheme;
 if(!scheme||schemeId&&schemeId!==scheme.id)throw Error('方案已切换，请重新读取节点');
 const id=typeof nodeId==='string'?nodeId.replace(/^scheme::/,''):null;
 const node=scheme.operatorGraph?.nodes?.find(n=>n.id===id);
 if(!node)throw Error('找不到目前方案的节点；历史运算记录不可在此改写');
 if(node.documentation===documentation)return {nodeId:id,changed:false,executionChanged:false};
 project.mutate('node_documentation_updated',()=>{node.documentation=documentation;},{schemeId:scheme.id,nodeId:id,executionChanged:false});
 return {nodeId:id,changed:true,executionChanged:false};
}
