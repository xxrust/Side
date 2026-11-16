import {experienceState,experienceApplicability,importEngineeringExperience} from './engineering-experience.js';
import {createEngineeringExperienceLibrary} from './engineering-experience-library.js';
import {discussUnderstanding} from './project-understanding-view.js';
import {visibleChoices} from './visible-choices.js';
const el=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
export function renderEngineeringExperience(view,state={}){
 const p=view.project,epoch=p.epoch,root=el('section'),error=el('p');root.className='project-understanding';error.setAttribute('role','status');state.tab??='project';const library=view.engineeringExperienceLibrary??=createEngineeringExperienceLibrary();
 const draw=()=>{const next=renderEngineeringExperience(view,state);if(root.isConnected)root.replaceWith(next);else if(view.projectCards.projectPanel?.dataset.kind==='experience')view.projectCards.projectPanelBody.replaceChildren(next);};
 const act=async fn=>{try{await fn();if(p.epoch===epoch)draw();}catch(e){error.textContent=e.message;}},button=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=()=>act(fn);return b;};
 const tabs=el('nav');for(const [id,label]of [['project','這個專案的經驗'],['library','跨專案經驗庫']]){const b=button(label,()=>state.tab=id);b.setAttribute('aria-current',state.tab===id?'page':'false');tabs.append(b);}root.append(tabs,error,el('p','保存方法、適用條件、前後實算與失敗。歷史經驗用來找方法，套用到新圖仍要重新驗證。'));
 if(state.tab==='project'){
  root.append(button('請 Agent 整理這次改進',()=>discussUnderstanding(view,'請讀 get_project_acceptance 和 get_engineering_experience，挑選同一固定基準的修改前後實算，核對修復、新退步、未解決和時間變化。用 record_engineering_experience 保存方法、適用條件、觀察、反例和限制。沒有實算或缺完整方案時保留缺項，不把推測寫成已驗證經驗。')),button('自己整理一份經驗',()=>state.editing=true));
  if(state.editing)root.append(editor());
  const records=experienceState(p).records;if(!records.length)root.append(el('p','目前還沒有工程經驗。先固定開發基準，保存修改前後的實算，再整理這次學到了什麼。'));
  for(const entry of [...records].reverse()){
   const card=el('article');card.className='understanding-observation';card.append(el('strong',entry.name),el('p','做法：'+entry.method),el('p','這次學到：'+entry.lesson),el('p','限制：'+entry.limits),el('p',`修復 ${entry.comparison.improved.length} 件，新退步 ${entry.comparison.regressed.length} 件，仍未解決 ${entry.comparison.unresolved.length} 件。`));
   if(entry.conditions.length)card.append(el('p','當時條件：'+entry.conditions.map(c=>c.name+'（'+c.description+'）').join('、')));
   card.append(el('small','基於同一份固定樣本的前後實算；不自動成為其他工件的證據。'));
   if(!entry.review)card.append(button('我已核對，保留這份經驗',()=>p.reviewEngineeringExperience(entry.id,{decision:'adopted',reason:'人類核對此份固定樣本比較、反例與限制後，同意保留為有條件的歷史經驗'})),button('證據不足，先退回',()=>p.reviewEngineeringExperience(entry.id,{decision:'rejected',reason:'人類認為方法、觀察或適用範圍仍需要補充'})));
   else{card.append(el('p',entry.review.decision==='adopted'?'人類已核對，保留原來的適用範圍。':'人類已退回，這份記錄仍保留。'));if(entry.review.decision==='adopted')card.append(button('收藏到跨專案經驗庫',async()=>{await library.save(entry);state.notice='已收藏；其他專案可以按方法、條件或現象搜尋。';}));}
   root.append(card);
  }
  for(const imported of experienceState(p).imports)root.append(el('p','參考中的歷史經驗：'+imported.entry.name+'。只作參考，尚未在本專案重新驗證。'));
 }else{
  const search=el('form'),query=el('input'),submit=el('button','搜尋經驗');query.type='search';query.placeholder='例如：陰影、錯邊、相對位置';query.setAttribute('aria-label','搜尋工程經驗');query.value=state.query||'';query.oninput=()=>state.query=query.value;submit.type='submit';search.append(query,submit);search.onsubmit=e=>{e.preventDefault();act(async()=>{state.results=await library.search({query:state.query||'',offset:0,limit:12});});};root.append(search);
  if(state.results){root.append(el('p',`找到 ${state.results.total} 份歷史經驗。`));for(const summary of state.results.entries){const card=el('article');card.className='understanding-observation';card.append(el('strong',summary.name),el('p',summary.lesson),el('p','限制：'+summary.limits),el('small','來源專案：'+summary.projectName),button('查看適用條件',async()=>{state.selected=await library.get(summary.id);}),button('加入本專案作為參考',async()=>{const saved=await library.get(summary.id);importEngineeringExperience(p,saved.entry,{libraryId:saved.id,sha256:saved.sha256});state.notice='已加入歷史參考；目前方案、人工答案及驗收狀態沒有因此改變。';}));root.append(card);}
   if(state.results.offset+12<state.results.total)root.append(button('下一組經驗',async()=>state.results=await library.search({query:state.query||'',offset:state.results.offset+12,limit:12})));
  }
  if(state.selected){const entry=state.selected.entry,match=experienceApplicability(p,entry),detail=el('article');detail.className='understanding-observation';detail.append(el('strong',entry.name),el('p','當時做法：'+entry.method),el('p','當時觀察：'+entry.lesson),el('p','不能擴大解讀的部分：'+entry.limits));for(const c of match.conditions)detail.append(el('p',c.name+'：'+c.description+'。'+({SAME_DESCRIPTION:'本專案有相同說明，仍需核對實際情況。',SAME_NAME_DIFFERENT_DESCRIPTION:'名稱相同，含義不同，需要先釐清。',NEEDS_CHECK:'目前專案尚未確認這項條件。'})[c.status]));root.append(detail);}
 }
 if(state.notice)root.append(el('p',state.notice));return root;
 function editor(){
  const executions=(p.data.datasetExecutions||[]).filter(e=>e.baselineId&&e.schemeSnapshot&&e.status!=='RUNNING');if(executions.length<2)return el('p','需要同一固定基準的兩次已保存實算。請先到「分類與驗收規格 → 回歸對比」完成比較。');
  const form=el('form');state.draft??={beforeId:executions.at(-2).id,afterId:executions.at(-1).id,proposal:'needs-more-data',counterexampleUnitIds:[]};const draft=state.draft;
  for(const [key,label]of [['beforeId','修改前的實算'],['afterId','修改後的實算']]){const row=el('label',label),choices=visibleChoices();choices.setAttribute('aria-label',label);for(const e of executions){const option=el('option',(e.startedAt||'未提供時間')+' · '+(e.status||''));option.value=e.id;choices.append(option);}choices.value=draft[key];choices.onchange=()=>draft[key]=choices.value;row.append(choices);form.append(row);}
  for(const [key,label]of [['name','這次經驗的名稱'],['method','實際做了什麼'],['lesson','從前後實算學到什麼'],['limits','還沒測過或不能確定什麼']]){const row=el('label',label),input=el('textarea');input.value=draft[key]||'';input.required=true;input.setAttribute('aria-label',label);input.oninput=()=>draft[key]=input.value;row.append(input);form.append(row);}
  const save=el('button','保存這次經驗，接著核對');save.type='submit';form.append(save,button('取消整理',()=>{state.editing=false;state.draft=null;}));form.onsubmit=e=>{e.preventDefault();act(()=>{p.recordEngineeringExperience(draft);state.editing=false;state.draft=null;});};return form;
 }
}
