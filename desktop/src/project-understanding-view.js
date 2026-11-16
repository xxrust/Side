import {understandingState,understandingKinds,understandingEntries,understandingMarkdown} from './project-understanding.js';
import {understandingObservations} from './semantic-observations.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
import {renderChatMarkdown} from './chat-markdown.js';
import {visibleChoices} from './visible-choices.js';
import {understandingEvidenceView} from './understanding-evidence-view.js';
import {invoke,isTauri} from '@tauri-apps/api/core';
import operationGuide from './operation-guide.generated.js';
import './project-understanding.css';
const el=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;};
const statusNames={known:'已知',assumed:'目前的假設',unresolved:'還沒弄清楚',PENDING_REVIEW:'等你核對',REVIEWED:'人類已核對',REJECTED:'已退回',STALE:'依據已改變，需要重新核對'};
function emptyContent(){return {goal:'',sources:[],...Object.fromEntries(Object.keys(understandingKinds).map(k=>[k,[]]))};}
export async function discussUnderstanding(view,text='請先讀 get_project_understanding 和目前圖像／標記，用常用語言整理我們對檢測的共同理解。說清要檢查什麼、圖中對象、它們的關係、要量的內容、缺陷和適用條件。把知道、假設和未解決的事分開，保留我說過的原話。用 propose_project_understanding 保存草案，讓我在共同理解面板核對；不要只在對話裡說已記住，也不要替我確認。'){
 const boardId=view.boardId,snapshot=view.project.captureInquirySnapshot(boardId,{itemIds:[],allowUnavailable:true});return view.onAsk?.({text,question:text,reference:{kind:'visual_inquiry',boardId,snapshot,revision:snapshot.revision},visual:{snapshot,images:[]}});
}
export function renderProjectUnderstanding(view,state={}){
 const p=view.project,epoch=p.epoch,s=understandingState(p),root=el('section',undefined,'project-understanding'),error=el('p',undefined,'understanding-error');error.setAttribute('role','status');state.tab??='document';
 const draw=()=>{const next=renderProjectUnderstanding(view,state);if(root.isConnected)root.replaceWith(next);else if(view.projectCards?.projectPanel?.dataset.kind==='understanding')view.projectCards.projectPanelBody.replaceChildren(next);};
 const action=async fn=>{try{await fn();if(p.epoch===epoch)draw();}catch(e){error.textContent=e.message;}},button=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=()=>action(fn);return b;};
 const tabs=el('nav',undefined,'understanding-tabs');for(const [id,label]of [['document','共同理解'],['observations','看圖核對'],['history','修改紀錄'],['guide','怎麼一起做好檢測']]){const b=button(label,()=>state.tab=id);b.setAttribute('aria-current',id===state.tab?'page':'false');tabs.append(b);}root.append(tabs,error);
 if(state.tab==='guide'){root.append(renderChatMarkdown(operationGuide));return root;}
 if(state.tab==='document'){
  const bar=el('div',undefined,'understanding-header-bar'),intro=el('p','用同一份內容說清我們要做什麼。你看到的說明，也是 Agent 讀取的含義。'),actions=el('div',undefined,'understanding-header-actions');
  actions.append(button('請 Agent 整理',()=>discussUnderstanding(view)),button('自己補充或修改',()=>{state.editing=true;state.draft??=structuredClone(s.pending?.content||s.current?.content||emptyContent());state.baseRevision=s.revision;}));
  bar.append(intro,actions);root.append(bar);
  const activeContent=s.current?.content||s.pending?.content;
  if(activeContent&&!state.editing){
   const overview=el('div',undefined,'understanding-ontology-grid');
   for(const [kind,title] of [['objects','檢測對象'],['relations','空間／裝配關係'],['quantities','幾何與量測'],['defects','缺陷定義'],['conditions','現場適用條件'],['questions','待釐清問題']]){
    const list=activeContent[kind]||[],known=list.filter(x=>x.state==='known').length,unresolved=list.filter(x=>x.state==='unresolved').length;
    const cell=el('div',undefined,'understanding-ontology-cell');cell.dataset.kind=kind;
    cell.append(el('small',title),el('strong',`${list.length} 項`),el('span',list.length?`已知 ${known} · 待確認 ${unresolved}`:'尚未記錄'));
    overview.append(cell);
   }
   root.append(overview);
  }
  if(s.pending&&!state.editing){
   const pending=el('article',undefined,'understanding-proposal');pending.append(el('strong','這份修改還沒生效'),el('p',s.pending.reason));
   const impact=s.pending.impact;pending.append(el('p',`新增 ${impact.added.length} 項，修改 ${impact.changed.length} 項，移除 ${impact.removed.length} 項。${impact.requiresRegression?'檢測含義有改變，需要核對受影響方案並重新回歸。':'目前沒有改變既有檢測含義。'}`));
   const pendingActions=el('div',undefined,'understanding-proposal-actions');
   pendingActions.append(button('我已看懂並確認這份理解',()=>p.confirmUnderstanding(s.pending.id)),button('先不採用，繼續討論',()=>{const id=s.pending.id;p.rejectUnderstanding(id,'人類選擇繼續討論，尚未採用這份提案');return discussUnderstanding(view,'我暫不採用剛才的共同理解提案。請先問我哪一處不對，保留目前已確認版本，不要重新猜一份答案。');}));
   pending.append(renderChatMarkdown(understandingMarkdown(s.pending.content,{revision:s.revision+1,status:'草案，等你核對'})),pendingActions);root.append(pending);
  }
  if(state.editing)root.append(editor());
  else{root.append(el('p',s.current?`目前已核對第 ${s.revision} 版。假設和未決問題仍按原狀保留。`:'目前還沒有已核對的版本。','understanding-version-note'),renderChatMarkdown(understandingMarkdown(s.current?.content)));if(s.current){const audit=auditSchemeUnderstanding(p,p.purposeScheme||{});const footer=el('div',undefined,'understanding-doc-footer');footer.append(el('p',audit.status==='BOUND'?'目前方案已連到這份理解；算法仍需實算與驗收。':audit.status==='UNBOUND'?'目前方案還沒連到共同理解。':'共同理解與方案需要重新核對。'),button('匯出這份說明',async()=>{if(isTauri())return invoke('save_understanding_document',{document:understandingMarkdown(s.current.content,{revision:s.revision,status:'人類已核對'})});const blob=new Blob([understandingMarkdown(s.current.content,{revision:s.revision,status:'人類已核對'})],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='共同理解.md';a.click();URL.revokeObjectURL(url);}));root.append(footer);}}
 }else if(state.tab==='observations'){
  root.append(el('p','看見線條還不夠，要核對它屬於哪個對象。推估、看不清與反例都應保留。'),button('請 Agent 連上圖像依據',()=>discussUnderstanding(view,'請讀共同理解和當前圖像標記／實算結果，把重要對象或量測連到真實證據，用 record_understanding_observation 保存。說明哪些直接看得到、哪些是推估、有哪些其他解釋及反例。圖像標記不是算法實測，請保留這個區別。')));
  const page=understandingObservations(p,{offset:state.offset||0,limit:12}),names=new Map(understandingEntries(s.current?.content).map(e=>[e.id,e.name]));
  if(!page.total)root.append(el('p','目前沒有保存的對象觀察。先在圖上標明，再請 Agent 連上依據。'));
  for(const observation of page.items){const card=el('article',undefined,'understanding-observation'),kind={visible:'直接看得到',estimated:'推估',ambiguous:'有其他解釋',not_observed:'目前沒看到',counterexample:'反例'}[observation.kind];card.append(el('strong',names.get(observation.aboutId)||'歷史對象'),el('span',`${kind} · ${statusNames[observation.status]}`),el('p',observation.explanation),el('p','還不能確認：'+observation.limitations),el('small',observation.evidence.scope));const detail=el('details');detail.append(el('summary','查看來源'),el('pre',JSON.stringify(observation.evidence,null,2)));card.append(understandingEvidenceView(view,observation),detail);if(observation.status==='PENDING_REVIEW'){card.append(button('含義與圖像對得上',()=>p.reviewUnderstandingObservation(observation.id,{decision:'accepted',reason:'人類已對照圖像與說明，接受此處對象含義；不代替整個方案驗收'})),button('這裡認錯或證據不足',()=>{p.reviewUnderstandingObservation(observation.id,{decision:'rejected',reason:'人類認為對象身份或證據需要修正'});return discussUnderstanding(view,`我退回了觀察 ${observation.id}：${observation.explanation}。請先問清楚認錯的位置或缺少的證據，修正定位與身份後再調判定門檻。`);}));}root.append(card);}
  const pager=el('nav');if((state.offset||0)>0)pager.append(button('上一組',()=>state.offset=Math.max(0,(state.offset||0)-12)));if(page.nextOffset!==null)pager.append(button('下一組',()=>state.offset=page.nextOffset));root.append(pager);
 }else{
  if(!s.history.length)root.append(el('p','目前還沒有已確認的修改。'));
  for(const revision of [...s.history].reverse()){const row=el('details');row.append(el('summary',`第 ${revision.revision} 版 · ${revision.reason}`),el('p',revision.at),renderChatMarkdown(understandingMarkdown(revision.content)),el('p',revision.impact.requiresRegression?'當時改變了檢測含義，需保留修改前後的回歸。':'此版沒有改變既有檢測含義。'));root.append(row);}
 }
 return root;
 function editor(){
  const form=el('form',undefined,'understanding-editor-form'),draft=state.draft,field=(label,value,fn,{large=false,cls=''}={})=>{const row=el('label',undefined,cls),input=el(large?'textarea':'input');row.append(el('span',label),input);input.value=value||'';input.setAttribute('aria-label',label);input.oninput=()=>fn(input.value);return row;};
  form.append(el('p','每項都用一般人聽得懂的話寫。人和 Agent 會使用同一段說明；不知道的部分直接寫不知道。'),field('要完成什麼檢測',draft.goal,value=>draft.goal=value,{large:true}));
  const jumps=el('nav',undefined,'understanding-category-jumps');jumps.setAttribute('aria-label','快速定位本體分類');
  const groupsMap=new Map();
  const addJump=(key,text)=>{const pill=el('span',text,'understanding-jump-pill');pill.tabIndex=0;pill.dataset.jumpKind=key;pill.setAttribute('aria-current',String((state.activeKind||'all')===key));pill.onclick=()=>{state.activeKind=key;for(const p of jumps.children)p.setAttribute('aria-current',String(p.dataset.jumpKind===key));for(const [k,g] of groupsMap)g.classList.toggle('is-filtered-out',key!=='all'&&k!==key);};jumps.append(pill);};
  addJump('all','全部類別');
  for(const [kind] of Object.entries(understandingKinds)){const short=({objects:'對象',relations:'關係',quantities:'量測',defects:'缺陷',conditions:'適用條件',questions:'問題'})[kind];addJump(kind,`${short} (${(draft[kind]||[]).length})`);}
  form.append(jumps);
  const sourceId=state.editSourceId??=('human-edit-'+crypto.randomUUID()),source={id:sourceId,kind:'human',ref:'共同理解面板：人類編輯',text:''};
  const objects=()=>draft.objects.map(o=>[o.id,o.name]),picker=(label,items,selected,onChange,multi=false)=>{const row=el('label'),choices=visibleChoices();choices.multiple=multi;choices.setAttribute('aria-label',label);for(const [id,name]of items){const option=el('option',name);option.value=id;option.selected=multi?selected?.includes(id):selected===id;choices.append(option);}if(!multi)choices.value=selected||'';choices.onchange=()=>onChange(multi?choices.selectedOptions.map(o=>o.value):choices.value);row.append(el('span',label),choices);return row;};
  for(const [kind,label]of Object.entries(understandingKinds)){
   const shortName=({objects:'對象',relations:'關係',quantities:'量測',defects:'缺陷',conditions:'適用條件',questions:'問題'})[kind];
   const group=el('section',undefined,'understanding-editor-group');group.dataset.kind=kind;
   if(state.activeKind&&state.activeKind!=='all'&&state.activeKind!==kind)group.classList.add('is-filtered-out');
   const groupHeader=el('header',undefined,'understanding-group-header');
   groupHeader.append(el('strong',label),el('span',`${draft[kind].length} 項`,'understanding-group-count'));
   group.append(groupHeader);groupsMap.set(kind,group);
   for(const entry of draft[kind]){const card=el('article');const touch=()=>{entry.sourceIds=[...new Set([...(entry.sourceIds||[]),sourceId])];};
    card.append(field(shortName+'名稱',entry.name,value=>{entry.name=value;touch();}),field(shortName+'說明',entry.description,value=>{entry.description=value;touch();},{large:true}),picker('這項說明目前有多確定',[['known','已知'],['assumed','目前的假設'],['unresolved','還沒弄清楚']],entry.state,value=>{entry.state=value;touch();}));
    if(kind==='relations')card.append(picker('哪個對象',objects(),entry.subjectId,value=>{entry.subjectId=value;touch();}),picker('和哪個對象有關',objects(),entry.objectId,value=>{entry.objectId=value;touch();}),field('它們是什麼關係',entry.predicate,value=>{entry.predicate=value;touch();}));
    if(kind==='objects')card.append(picker('它是哪個對象的一部分',[['','獨立對象'],...objects().filter(([id])=>id!==entry.id)],entry.parentId||'',value=>{if(value)entry.parentId=value;else delete entry.parentId;touch();}));
    if(kind==='quantities'||kind==='defects')card.append(picker('涉及哪些對象',objects(),entry.subjectIds||[],value=>{entry.subjectIds=value;touch();},true));
    if(kind==='quantities')card.append(picker('以哪些對象為基準',objects(),entry.referenceIds||[],value=>{entry.referenceIds=value;touch();},true),picker('這項量測在描述哪個關係',[['','沒有指定關係'],...draft.relations.map(r=>[r.id,r.name])],entry.relationId||'',value=>{if(value)entry.relationId=value;else delete entry.relationId;touch();}),field('量測單位',entry.unit,value=>{entry.unit=value;touch();}));
    if(kind==='defects')card.append(picker('依據哪些量測',draft.quantities.map(q=>[q.id,q.name]),entry.quantityIds||[],value=>{entry.quantityIds=value;touch();},true),picker('涉及哪些關係',draft.relations.map(r=>[r.id,r.name]),entry.relationIds||[],value=>{entry.relationIds=value;touch();},true));
    if(kind==='conditions'||kind==='questions')card.append(picker('這項說明和哪些內容有關',understandingEntries(draft).filter(e=>e.id!==entry.id).map(e=>[e.id,e.name]),entry.aboutIds||[],value=>{entry.aboutIds=value;touch();},true));
    if(kind==='conditions'){const check=el('input'),row=el('label','驗收時需要有這種情況的樣本');check.type='checkbox';check.checked=!!entry.requiredForAcceptance;check.onchange=()=>{entry.requiredForAcceptance=check.checked;touch();};row.prepend(check);card.append(row);}
    card.append(button('移除此項',()=>{draft[kind]=draft[kind].filter(e=>e!==entry);}));group.append(card);
   }
   group.append(button('新增'+shortName,()=>draft[kind].push({id:crypto.randomUUID(),name:'',description:'',state:'unresolved',sourceIds:[sourceId],...(['quantities','defects'].includes(kind)?{subjectIds:[],referenceIds:[],relationIds:[],quantityIds:[]}:{}),...(['conditions','questions'].includes(kind)?{aboutIds:[]}:{}),...(kind==='conditions'?{requiredForAcceptance:false}:{})})));form.append(group);
  }
  form.append(field('為什麼這樣修改',state.reason||'',value=>state.reason=value,{large:true}));const save=el('button','保存草案，接著核對','primary'),footer=el('div',undefined,'understanding-editor-actions');save.type='submit';footer.append(save,button('取消編輯',()=>{state.editing=false;delete state.draft;delete state.reason;delete state.editSourceId;}));form.append(footer);
  form.onsubmit=event=>{event.preventDefault();action(()=>{const used=draft.sources.filter(s=>s.id!==sourceId);source.text=[draft.goal,...understandingEntries(draft).filter(e=>e.sourceIds.includes(sourceId)).map(e=>e.name+'：'+e.description),state.reason||''].join('\n');used.push(source);draft.sources=used;if(!draft.sources.length)draft.sources=[source];p.proposeUnderstanding(draft,{expectedRevision:state.baseRevision,reason:state.reason||'人類補充檢測含義',actor:'human'});state.editing=false;delete state.draft;delete state.reason;delete state.editSourceId;});};return form;
 }
}
