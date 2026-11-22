const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const list=value=>Array.isArray(value)?value:[];
export function ontologyEvidence(project){
 const boards=list(project?.data?.visualInquiry?.boards),agentAnnotations=[],agentGeometry=[];
 for(const board of boards)for(const item of list(board.items)){
  for(const annotation of list(item.annotations))if(annotation.author==='agent')agentAnnotations.push(annotation);
  for(const tool of list(item.geometryTools))if(tool.author==='agent')agentGeometry.push(tool);
 }
 return {boards:boards.length,agentAnnotations,agentGeometry};
}
export function renderOntologyGuide({project,onAsk}={}){
 const state=understandingState(project||{}),entries=understandingEntries(state.current?.content),unresolved=entries.filter(e=>e.state==='unresolved'||e.kind==='questions'),observations=project?.data?understandingObservations(project,{limit:200}).items:[],audit=auditSchemeUnderstanding(project||{},project?.purposeScheme||project?.data?.purposeScheme||{}),root=el('section',undefined,'ontology-guide');root.setAttribute('aria-label','共同理解与图像依据');
 const heading=el('header'),title=el('h3','我们对检测的理解'),status=el('span',state.current?`人类已核对第 ${state.revision} 版${state.pending?'，另有修改待核对':''}`:'还没有一起核对检测含义','ontology-guide-status');heading.append(title,status);root.append(heading);
 root.append(el('p','先说清图中是什么、要检查什么，再核对算法找到的线和物体是否对得上。画过图不代表已达成共识。','ontology-guide-intro'));
 const grid=el('div',undefined,'ontology-guide-steps');for(const [id,h,c]of [['objects','对象与关系',`${entries.filter(e=>['objects','relations'].includes(e.kind)).length} 项已保存的含义`],['evidence','看图核对',`${observations.filter(o=>o.status==='REVIEWED').length} 项已核对，${observations.filter(o=>o.status==='PENDING_REVIEW').length} 项待核对`],['questions','还不知道的事',`${unresolved.length} 项；不会自动当作已知`],['decision','方案是否对得上',audit.status==='BOUND'?'含义已绑定，仍需实算与验收':audit.status==='UNBOUND'?'方案尚未连到共同理解':'含义有变，需要重新核对']]){const card=el('article',undefined,'ontology-guide-step');card.dataset.step=id;card.append(el('strong',h),el('p',c));grid.append(card);}root.append(grid);
 const ask=el('button','请 Agent 整理共同理解');ask.type='button';ask.onclick=()=>onAsk?.('请先 get_project_understanding，结合真实图像、标记和我的说明，用常用语言整理对象、关系、量测、缺陷、适用条件与未知。以 propose_project_understanding 保存待核对提案，再把重要主张连到真实观察；不要以画图数量宣称达成共识。');root.append(ask);return root;
}
import {understandingState,understandingEntries} from './project-understanding.js';
import {understandingObservations} from './semantic-observations.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
