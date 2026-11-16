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
 const state=understandingState(project||{}),entries=understandingEntries(state.current?.content),unresolved=entries.filter(e=>e.state==='unresolved'||e.kind==='questions'),observations=project?.data?understandingObservations(project,{limit:200}).items:[],audit=auditSchemeUnderstanding(project||{},project?.purposeScheme||project?.data?.purposeScheme||{}),root=el('section',undefined,'ontology-guide');root.setAttribute('aria-label','共同理解與圖像依據');
 const heading=el('header'),title=el('h3','我們對檢測的理解'),status=el('span',state.current?`人類已核對第 ${state.revision} 版${state.pending?'，另有修改待核對':''}`:'還沒有一起核對檢測含義','ontology-guide-status');heading.append(title,status);root.append(heading);
 root.append(el('p','先說清圖中是什麼、要檢查什麼，再核對算法找到的線和物體是否對得上。畫過圖不代表已達成共識。','ontology-guide-intro'));
 const grid=el('div',undefined,'ontology-guide-steps');for(const [id,h,c]of [['objects','對象與關係',`${entries.filter(e=>['objects','relations'].includes(e.kind)).length} 項已保存的含義`],['evidence','看圖核對',`${observations.filter(o=>o.status==='REVIEWED').length} 項已核對，${observations.filter(o=>o.status==='PENDING_REVIEW').length} 項待核對`],['questions','還不知道的事',`${unresolved.length} 項；不會自動當作已知`],['decision','方案是否對得上',audit.status==='BOUND'?'含義已綁定，仍需實算與驗收':audit.status==='UNBOUND'?'方案尚未連到共同理解':'含義有變，需要重新核對']]){const card=el('article',undefined,'ontology-guide-step');card.dataset.step=id;card.append(el('strong',h),el('p',c));grid.append(card);}root.append(grid);
 const ask=el('button','請 Agent 整理共同理解');ask.type='button';ask.onclick=()=>onAsk?.('請先 get_project_understanding，結合真實圖像、標記和我的說明，用常用語言整理對象、關係、量測、缺陷、適用條件與未知。以 propose_project_understanding 保存待核對提案，再把重要主張連到真實觀察；不要以畫圖數量宣稱達成共識。');root.append(ask);return root;
}
import {understandingState,understandingEntries} from './project-understanding.js';
import {understandingObservations} from './semantic-observations.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
