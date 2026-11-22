import {experienceState,experienceApplicability,importEngineeringExperience} from './engineering-experience.js';
import {createEngineeringExperienceLibrary} from './engineering-experience-library.js';
import {discussUnderstanding} from './project-understanding-view.js';
import {visibleChoices} from './visible-choices.js';
const el=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
export function renderEngineeringExperience(view,state={}){
 const p=view.project,epoch=p.epoch,root=el('section'),error=el('p');root.className='project-understanding';error.setAttribute('role','status');state.tab??='project';const library=view.engineeringExperienceLibrary??=createEngineeringExperienceLibrary();
 const draw=()=>{const next=renderEngineeringExperience(view,state);if(root.isConnected)root.replaceWith(next);else if(view.projectCards.projectPanel?.dataset.kind==='experience')view.projectCards.projectPanelBody.replaceChildren(next);};
 const act=async fn=>{try{await fn();if(p.epoch===epoch)draw();}catch(e){error.textContent=e.message;}},button=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=()=>act(fn);return b;};
 const tabs=el('nav');for(const [id,label]of [['project','这个项目的经验'],['library','跨项目经验库']]){const b=button(label,()=>state.tab=id);b.setAttribute('aria-current',state.tab===id?'page':'false');tabs.append(b);}root.append(tabs,error,el('p','保存方法、适用条件、前后实算与失败。历史经验用来找方法，套用到新图仍要重新验证。'));
 if(state.tab==='project'){
  root.append(button('请 Agent 整理这次改进',()=>discussUnderstanding(view,'请读 get_project_acceptance 和 get_engineering_experience，挑选同一固定基准的修改前后实算，核对修复、新退步、未解决和时间变化。用 record_engineering_experience 保存方法、适用条件、观察、反例和限制。没有实算或缺完整方案时保留缺项，不把推测写成已验证经验。')),button('自己整理一份经验',()=>state.editing=true));
  if(state.editing)root.append(editor());
  const records=experienceState(p).records;if(!records.length)root.append(el('p','目前还没有工程经验。先固定开发基准，保存修改前后的实算，再整理这次学到了什么。'));
  for(const entry of [...records].reverse()){
   const card=el('article');card.className='understanding-observation';card.append(el('strong',entry.name),el('p','做法：'+entry.method),el('p','这次学到：'+entry.lesson),el('p','限制：'+entry.limits),el('p',`修复 ${entry.comparison.improved.length} 件，新退步 ${entry.comparison.regressed.length} 件，仍未解决 ${entry.comparison.unresolved.length} 件。`));
   if(entry.conditions.length)card.append(el('p','当时条件：'+entry.conditions.map(c=>c.name+'（'+c.description+'）').join('、')));
   card.append(el('small','基于同一份固定样本的前后实算；不自动成为其他工件的证据。'));
   if(!entry.review)card.append(button('我已核对，保留这份经验',()=>p.reviewEngineeringExperience(entry.id,{decision:'adopted',reason:'人类核对此份固定样本比较、反例与限制后，同意保留为有条件的历史经验'})),button('证据不足，先退回',()=>p.reviewEngineeringExperience(entry.id,{decision:'rejected',reason:'人类认为方法、观察或适用范围仍需要补充'})));
   else{card.append(el('p',entry.review.decision==='adopted'?'人类已核对，保留原来的适用范围。':'人类已退回，这份记录仍保留。'));if(entry.review.decision==='adopted')card.append(button('收藏到跨项目经验库',async()=>{await library.save(entry);state.notice='已收藏；其他项目可以按方法、条件或现象搜寻。';}));}
   root.append(card);
  }
  for(const imported of experienceState(p).imports)root.append(el('p','参考中的历史经验：'+imported.entry.name+'。只作参考，尚未在本项目重新验证。'));
 }else{
  const search=el('form'),query=el('input'),submit=el('button','搜寻经验');query.type='search';query.placeholder='例如：阴影、错边、相对位置';query.setAttribute('aria-label','搜寻工程经验');query.value=state.query||'';query.oninput=()=>state.query=query.value;submit.type='submit';search.append(query,submit);search.onsubmit=e=>{e.preventDefault();act(async()=>{state.results=await library.search({query:state.query||'',offset:0,limit:12});});};root.append(search);
  if(state.results){root.append(el('p',`找到 ${state.results.total} 份历史经验。`));for(const summary of state.results.entries){const card=el('article');card.className='understanding-observation';card.append(el('strong',summary.name),el('p',summary.lesson),el('p','限制：'+summary.limits),el('small','来源项目：'+summary.projectName),button('查看适用条件',async()=>{state.selected=await library.get(summary.id);}),button('加入本项目作为参考',async()=>{const saved=await library.get(summary.id);importEngineeringExperience(p,saved.entry,{libraryId:saved.id,sha256:saved.sha256});state.notice='已加入历史参考；目前方案、人工答案及验收状态没有因此改变。';}));root.append(card);}
   if(state.results.offset+12<state.results.total)root.append(button('下一组经验',async()=>state.results=await library.search({query:state.query||'',offset:state.results.offset+12,limit:12})));
  }
  if(state.selected){const entry=state.selected.entry,match=experienceApplicability(p,entry),detail=el('article');detail.className='understanding-observation';detail.append(el('strong',entry.name),el('p','当时做法：'+entry.method),el('p','当时观察：'+entry.lesson),el('p','不能扩大解读的部分：'+entry.limits));for(const c of match.conditions)detail.append(el('p',c.name+'：'+c.description+'。'+({SAME_DESCRIPTION:'本项目有相同说明，仍需核对实际情况。',SAME_NAME_DIFFERENT_DESCRIPTION:'名称相同，含义不同，需要先理清。',NEEDS_CHECK:'目前项目尚未确认这项条件。'})[c.status]));root.append(detail);}
 }
 if(state.notice)root.append(el('p',state.notice));return root;
 function editor(){
  const executions=(p.data.datasetExecutions||[]).filter(e=>e.baselineId&&e.schemeSnapshot&&e.status!=='RUNNING');if(executions.length<2)return el('p','需要同一固定基准的两次已保存实算。请先到「分类与验收规格 → 回归对比」完成比较。');
  const form=el('form');state.draft??={beforeId:executions.at(-2).id,afterId:executions.at(-1).id,proposal:'needs-more-data',counterexampleUnitIds:[]};const draft=state.draft;
  for(const [key,label]of [['beforeId','修改前的实算'],['afterId','修改后的实算']]){const row=el('label',label),choices=visibleChoices();choices.setAttribute('aria-label',label);for(const e of executions){const option=el('option',(e.startedAt||'未提供时间')+' · '+(e.status||''));option.value=e.id;choices.append(option);}choices.value=draft[key];choices.onchange=()=>draft[key]=choices.value;row.append(choices);form.append(row);}
  for(const [key,label]of [['name','这次经验的名称'],['method','实际做了什么'],['lesson','从前后实算学到什么'],['limits','还没测过或不能确定什么']]){const row=el('label',label),input=el('textarea');input.value=draft[key]||'';input.required=true;input.setAttribute('aria-label',label);input.oninput=()=>draft[key]=input.value;row.append(input);form.append(row);}
  const save=el('button','保存这次经验，接着核对');save.type='submit';form.append(save,button('取消整理',()=>{state.editing=false;state.draft=null;}));form.onsubmit=e=>{e.preventDefault();act(()=>{p.recordEngineeringExperience(draft);state.editing=false;state.draft=null;});};return form;
 }
}
