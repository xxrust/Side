import {understandingState,understandingKinds,understandingEntries,understandingMarkdown} from './project-understanding.js';
import {buildDiscussionLedger} from './understanding-discussion-ledger.js';
import {renderOntologyPortalBar,renderOntologyStoryView,renderOntologyGraphView,buildStandaloneOntologyHtml} from './ontology-visual-reader.js';
import {understandingObservations} from './semantic-observations.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';
import {renderChatMarkdown} from './chat-markdown.js';
import {visibleChoices} from './visible-choices.js';
import {understandingEvidenceView} from './understanding-evidence-view.js';
import {invoke,isTauri} from '@tauri-apps/api/core';
import operationGuide from './operation-guide.generated.js';
import './project-understanding.css';
const el=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;};
const statusNames={known:'已知',assumed:'目前的假设',unresolved:'还没弄清楚',refuted:'已否定',PENDING_REVIEW:'等你核对',REVIEWED:'人类已核对',REJECTED:'已退回',STALE:'依据已改变，需要重新核对'};
function emptyContent(){return {goal:'',sources:[],...Object.fromEntries(Object.keys(understandingKinds).map(k=>[k,[]]))};}
export async function discussUnderstanding(view,text='请先读 get_project_understanding 和目前图像／标记，用常用语言整理我们对检测的共同理解。说清要检查什么、图中对象、它们的关系、要量的内容、缺陷和适用条件。把知道、假设和未解决的事分开，保留我说过的原话。用 propose_project_understanding 保存草案，让我在共同理解面板核对；不要只在对话里说已记住，也不要替我确认。'){
 const boardId=view.boardId,snapshot=view.project.captureInquirySnapshot(boardId,{itemIds:[],allowUnavailable:true});return view.onAsk?.({text,question:text,reference:{kind:'visual_inquiry',boardId,snapshot,revision:snapshot.revision},visual:{snapshot,images:[]}});
}
function defaultBatchDiscussionPrompt(ledger){
 if(!ledger.undiscussed.length)return undefined;
 const missing=ledger.undiscussed.map(item=>`- ${item.topicLabel}：${item.title}`).join('\n');
 return `请先读 get_project_understanding 与目前项目资料，目前有以下尚未讨论或待齐全的项目：\n${missing}\n请依据已掌握的图像、标记与规则逐项和我确认，确认后再用 propose_project_understanding 保存草案到共同理解面板（不要自行替我最终定案）。`;
}
export function renderProjectUnderstanding(view,state={}){
 const p=view.project,epoch=p.epoch,s=understandingState(p),root=el('section',undefined,'project-understanding'),error=el('p',undefined,'understanding-error');error.setAttribute('role','status');state.tab??='document';
 const draw=()=>{const next=renderProjectUnderstanding(view,state);if(root.isConnected)root.replaceWith(next);else if(view.projectCards?.projectPanel?.dataset.kind==='understanding')view.projectCards.projectPanelBody.replaceChildren(next);};
 const action=async fn=>{try{await fn();if(p.epoch===epoch)draw();}catch(e){error.textContent=e.message;}},button=(label,fn,cls='')=>{const b=el('button',label,cls);b.type='button';b.onclick=()=>action(fn);return b;};
 const tabs=el('nav',undefined,'understanding-tabs');
 for(const [id,label]of [['document','共同理解'],['observations','看图核对'],['history','修改记录']]){
  const b=button(label,()=>state.tab=id);b.setAttribute('aria-current',id===state.tab?'page':'false');tabs.append(b);
 }
 const guideBtn=button('？',()=>state.tab=state.tab==='guide'?'document':'guide','understanding-guide-toggle');
 guideBtn.title='协作说明';guideBtn.setAttribute('aria-label','协作说明');guideBtn.setAttribute('aria-current',state.tab==='guide'?'page':'false');
 tabs.append(guideBtn);root.append(tabs,error);
 if(state.tab==='guide'){root.append(renderChatMarkdown(operationGuide));return root;}
 if(state.tab==='document'){
  const ledger=buildDiscussionLedger(p);
  const startEdit=(jumpKind='all',seedKind=null)=>{
   state.editing=true;
   state.draft??=structuredClone(s.pending?.content||s.current?.content||emptyContent());
   state.baseRevision=s.revision;
   state.activeKind=jumpKind||'all';
   const editSourceId=state.editSourceId??=('human-edit-'+crypto.randomUUID());
   if(seedKind&&understandingKinds[seedKind]&&!state.draft[seedKind].length){
    state.draft[seedKind].push({id:crypto.randomUUID(),name:'',description:'',state:'unresolved',sourceIds:[editSourceId],...(['quantities','defects'].includes(seedKind)?{subjectIds:[],referenceIds:[],relationIds:[],quantityIds:[]}:{}),...(['conditions','questions'].includes(seedKind)?{aboutIds:[]}:{}),...(seedKind==='conditions'?{requiredForAcceptance:false}:{})});
   }
  };
  const bar=el('div',undefined,'understanding-header-bar');
  const statusWrap=el('div',undefined,'understanding-status-summary');
  const pills=el('div',undefined,'understanding-status-pills');
  const addPill=(cls,text)=>{const pill=el('span',text,'understanding-status-pill '+cls);pills.append(pill);};
  addPill(ledger.counts.undiscussed?'is-missing':'is-ok',`还没讨论 ${ledger.counts.undiscussed}`);
  if(ledger.counts.inDiscussion)addPill('is-pending',`待确认／假设 ${ledger.counts.inDiscussion}`);
  addPill('is-done',`已讨论 ${ledger.counts.discussed}`);
  statusWrap.append(pills,el('small',s.current?`目前已核对第 ${s.revision} 版${s.pending?'（另有新草案待核对）':''}`:'尚未正式定版 · 请先补齐未讨论项目再确认'));
  const actions=el('div',undefined,'understanding-header-actions');
  actions.append(
   button(ledger.counts.undiscussed?'请 Agent 一起讨论缺项':'请 Agent 整理更新',()=>discussUnderstanding(view,defaultBatchDiscussionPrompt(ledger)),'primary'),
   button('自己补充或修改',()=>startEdit('all'))
  );
  bar.append(statusWrap,actions);root.append(bar);
  if(s.pending&&!state.editing){
   const pending=el('article',undefined,'understanding-proposal');pending.append(el('strong','Agent 已整理新草案，等你核对定案'),el('p',s.pending.reason));
   const impact=s.pending.impact;pending.append(el('p',`新增 ${impact.added.length} 项，修改 ${impact.changed.length} 项，移除 ${impact.removed.length} 项。${impact.requiresRegression?'检测含义有改变，需要核对受影响方案并重新回归。':'目前没有改变既有检测含义。'}`));
   const pendingActions=el('div',undefined,'understanding-proposal-actions');
   pendingActions.append(button('我已看懂并确认这份理解',()=>p.confirmUnderstanding(s.pending.id),'primary'),button('先不采用，继续讨论',()=>{const id=s.pending.id;p.rejectUnderstanding(id,'人类选择继续讨论，尚未采用这份提案');return discussUnderstanding(view,'我暂不采用刚才的共同理解提案。请先问我哪一处不对，保留目前已确认版本，不要重新猜一份答案。');}));
   pending.append(renderChatMarkdown(understandingMarkdown(s.pending.content,{revision:s.revision+1,status:'草案，等你核对'})),pendingActions);root.append(pending);
  }
  if(state.editing)root.append(editor());
  else{
   const docContent=s.current?.content||s.pending?.content||null;
   const docRevision=s.current?s.revision:(s.pending?s.revision+1:0);
   const docStatusLabel=s.current?(s.pending?'已核对 · 另有新草案':'人类已核对'):(s.pending?'草案待核对':'尚未定版');
   if(!state.viewMode)state.viewMode=s.current&&!ledger.counts.undiscussed?'story':'ledger';
   const exportMarkdown=async()=>{
    const md=understandingMarkdown(docContent,{revision:docRevision,status:docStatusLabel});
    if(isTauri())return invoke('save_understanding_document',{document:md});
    const blob=new Blob([md],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='共同理解.md';a.click();URL.revokeObjectURL(url);
   };
   const exportHtml=()=>{
    const domName=document.getElementById('projectName')?.textContent?.trim();
    const projectName=(domName&&domName!=='新的视觉项目')?domName:(p.purposeScheme?.title||'视觉检测项目');
    const html=buildStandaloneOntologyHtml({projectName,content:docContent,revision:docRevision,statusLabel:docStatusLabel,classificationSpec:p.purposeScheme?.classificationSpec});
    const blob=new Blob([html],{type:'text/html;charset=utf-8'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=`${projectName.replace(/[\\/:*?"<>|]/g,'_')}-项目本体图谱.html`;a.click();URL.revokeObjectURL(url);
   };
   root.append(renderOntologyPortalBar({
    activeMode:state.viewMode,
    counts:ledger.counts,
    revision:s.revision,
    hasContent:Boolean(docContent),
    onSelectMode:mode=>{state.viewMode=mode;draw();},
    onExportHtml:exportHtml
   }));
   if(state.viewMode==='story'){
    root.append(renderOntologyStoryView({
     project:p,
     content:docContent,
     revision:docRevision,
     statusLabel:docStatusLabel,
     schemeAudit:auditSchemeUnderstanding(p,p.purposeScheme||{}),
     onDiscuss:prompt=>discussUnderstanding(view,prompt),
     onEdit:kind=>{startEdit(kind||'all');draw();},
     onSwitchMode:mode=>{state.viewMode=mode;draw();},
     onExportHtml:docContent?exportHtml:undefined,
     onExportMarkdown:docContent?exportMarkdown:undefined
    }));
   }else if(state.viewMode==='graph'){
    root.append(renderOntologyGraphView({
     content:docContent,
     onDiscuss:prompt=>discussUnderstanding(view,prompt),
     onEdit:kind=>{startEdit(kind||'all');draw();}
    }));
   }else{
    const renderLedgerSection=(cls,title,items,{editable=true,emptyText=null}={})=>{
     if(!items.length&&!emptyText)return;
     const sec=el('section',undefined,'understanding-ledger-section '+cls);
     const head=el('header',undefined,'understanding-ledger-head');
     head.append(el('h3',title),el('span',`${items.length} 项`,'understanding-group-count'));
     sec.append(head);
     if(!items.length){sec.append(el('p',emptyText,'understanding-ledger-empty'));root.append(sec);return;}
     for(const item of items){
      const card=el('article',undefined,'understanding-ledger-card');
      const top=el('div',undefined,'understanding-ledger-top');
      top.append(el('span',item.topicLabel,'understanding-topic-tag'));
      if(item.origin)top.append(el('small',item.origin,'understanding-topic-origin'));
      const rowActions=el('div',undefined,'understanding-ledger-actions');
      if(item.discussPrompt)rowActions.append(button('与 Agent 讨论',()=>discussUnderstanding(view,item.discussPrompt)));
      if(item.actionKind==='consultation'){
       if(view.projectCards?.openProjectPanel)rowActions.append(button('前往待咨询',()=>view.projectCards.openProjectPanel('consultation')));
      }else if(editable){
       const jump=item.jumpKind&&understandingKinds[item.jumpKind]?item.jumpKind:'all';
       const seed=item.id?.startsWith('missing-')&&understandingKinds[item.kind]?item.kind:null;
       rowActions.append(button('补充',()=>startEdit(jump,seed)));
      }
      if(rowActions.childElementCount)top.append(rowActions);
      card.append(top,el('strong',item.title),el('p',item.summary));
      sec.append(card);
     }
     root.append(sec);
    };
    renderLedgerSection('is-undiscussed','一、还没讨论（需先一起对齐）',ledger.undiscussed,{emptyText:'所有必要讨论项都已有记录，可切换上方「图文说明书」或「关系与判定图谱」查看全貌。'});
    renderLedgerSection('is-in-discussion','二、讨论中／目前假设（待拍板）',ledger.inDiscussion);
    renderLedgerSection('is-discussed','三、已讨论／已确认',ledger.discussed,{editable:Boolean(s.current||s.pending),emptyText:'目前尚未有已确认项；可先从上方「还没讨论」与 Agent 对齐或手动补充。'});
    if(s.current){
     const docBox=el('details',undefined,'understanding-full-doc');
     docBox.open=false;
     docBox.append(el('summary',`完整共同理解文件（目前已核对第 ${s.revision} 版）`),renderChatMarkdown(understandingMarkdown(s.current.content,{revision:s.revision,status:'人类已核对'})));
     const audit=auditSchemeUnderstanding(p,p.purposeScheme||{});const footer=el('div',undefined,'understanding-doc-footer');footer.append(el('p',audit.status==='BOUND'?'目前方案已连到这份理解；算法仍需实算与验收。':audit.status==='UNBOUND'?'目前方案还没连到共同理解。':'共同理解与方案需要重新核对。'),button('导出交互式 HTML 图谱',exportHtml),button('导出这份说明',exportMarkdown));
     docBox.append(footer);root.append(docBox);
    }
   }
  }
 }else if(state.tab==='observations'){
  root.append(el('p','看见线条还不够，要核对它属于哪个对象。推估、看不清与反例都应保留。'),button('请 Agent 连上图像依据',()=>discussUnderstanding(view,'请读共同理解和当前图像标记／实算结果，把重要对象或量测连到真实证据，用 record_understanding_observation 保存。说明哪些直接看得到、哪些是推估、有哪些其他解释及反例。图像标记不是算法实测，请保留这个区别。')));
  const page=understandingObservations(p,{offset:state.offset||0,limit:12}),names=new Map(understandingEntries(s.current?.content).map(e=>[e.id,e.name]));
  if(!page.total)root.append(el('p','目前没有保存的对象观察。先在图上标明，再请 Agent 连上依据。'));
  for(const observation of page.items){const card=el('article',undefined,'understanding-observation'),kind={visible:'直接看得到',estimated:'推估',ambiguous:'有其他解释',not_observed:'目前没看到',counterexample:'反例'}[observation.kind];card.append(el('strong',names.get(observation.aboutId)||'历史对象'),el('span',`${kind} · ${statusNames[observation.status]}`),el('p',observation.explanation),el('p','还不能确认：'+observation.limitations),el('small',observation.evidence.scope));const detail=el('details');detail.append(el('summary','查看来源'),el('pre',JSON.stringify(observation.evidence,null,2)));card.append(understandingEvidenceView(view,observation),detail);if(observation.status==='PENDING_REVIEW'){card.append(button('含义与图像对得上',()=>p.reviewUnderstandingObservation(observation.id,{decision:'accepted',reason:'人类已对照图像与说明，接受此处对象含义；不代替整个方案验收'})),button('这里认错或证据不足',()=>{p.reviewUnderstandingObservation(observation.id,{decision:'rejected',reason:'人类认为对象身份或证据需要修正'});return discussUnderstanding(view,`我退回了观察 ${observation.id}：${observation.explanation}。请先问清楚认错的位置或缺少的证据，修正定位与身份后再调判定门槛。`);}));}root.append(card);}
  const pager=el('nav');if((state.offset||0)>0)pager.append(button('上一组',()=>state.offset=Math.max(0,(state.offset||0)-12)));if(page.nextOffset!==null)pager.append(button('下一组',()=>state.offset=page.nextOffset));root.append(pager);
 }else{
  if(!s.history.length)root.append(el('p','目前还没有已确认的修改。'));
  for(const revision of [...s.history].reverse()){const row=el('details');row.append(el('summary',`第 ${revision.revision} 版 · ${revision.reason}`),el('p',revision.at),renderChatMarkdown(understandingMarkdown(revision.content)),el('p',revision.impact.requiresRegression?'当时改变了检测含义，需保留修改前后的回归。':'此版没有改变既有检测含义。'));root.append(row);}
 }
 return root;
 function editor(){
  const form=el('form',undefined,'understanding-editor-form'),draft=state.draft,field=(label,value,fn,{large=false,cls=''}={})=>{const row=el('label',undefined,cls),input=el(large?'textarea':'input');row.append(el('span',label),input);input.value=value||'';input.setAttribute('aria-label',label);input.oninput=()=>fn(input.value);return row;};
  form.append(el('p','每项都用一般人听得懂的话写。人和 Agent 会使用同一段说明；不知道的部分直接写不知道。'),field('要完成什么检测',draft.goal,value=>draft.goal=value,{large:true}));
  const jumps=el('nav',undefined,'understanding-category-jumps');jumps.setAttribute('aria-label','快速定位本体分类');
  const groupsMap=new Map();
  const addJump=(key,text)=>{const pill=el('span',text,'understanding-jump-pill');pill.tabIndex=0;pill.dataset.jumpKind=key;pill.setAttribute('aria-current',String((state.activeKind||'all')===key));pill.onclick=()=>{state.activeKind=key;for(const p of jumps.children)p.setAttribute('aria-current',String(p.dataset.jumpKind===key));for(const [k,g] of groupsMap)g.classList.toggle('is-filtered-out',key!=='all'&&k!==key);};jumps.append(pill);};
  addJump('all','全部类别');
  for(const [kind] of Object.entries(understandingKinds)){const short=({objects:'对象',relations:'关系',quantities:'量测',defects:'缺陷',conditions:'适用条件',questions:'问题'})[kind];addJump(kind,`${short} (${(draft[kind]||[]).length})`);}
  form.append(jumps);
  const sourceId=state.editSourceId??=('human-edit-'+crypto.randomUUID()),source={id:sourceId,kind:'human',ref:'共同理解面板：人类编辑',text:''};
  const objects=()=>draft.objects.map(o=>[o.id,o.name]),picker=(label,items,selected,onChange,multi=false)=>{const row=el('label'),choices=visibleChoices();choices.multiple=multi;choices.setAttribute('aria-label',label);for(const [id,name]of items){const option=el('option',name);option.value=id;option.selected=multi?selected?.includes(id):selected===id;choices.append(option);}if(!multi)choices.value=selected||'';choices.onchange=()=>onChange(multi?choices.selectedOptions.map(o=>o.value):choices.value);row.append(el('span',label),choices);return row;};
  for(const [kind,label]of Object.entries(understandingKinds)){
   const shortName=({objects:'对象',relations:'关系',quantities:'量测',defects:'缺陷',conditions:'适用条件',questions:'问题'})[kind];
   const group=el('section',undefined,'understanding-editor-group');group.dataset.kind=kind;
   if(state.activeKind&&state.activeKind!=='all'&&state.activeKind!==kind)group.classList.add('is-filtered-out');
   const groupHeader=el('header',undefined,'understanding-group-header');
   groupHeader.append(el('strong',label),el('span',`${draft[kind].length} 项`,'understanding-group-count'));
   group.append(groupHeader);groupsMap.set(kind,group);
   for(const entry of draft[kind]){const card=el('article');const touch=()=>{entry.sourceIds=[...new Set([...(entry.sourceIds||[]),sourceId])];};
    card.append(field(shortName+'名称',entry.name,value=>{entry.name=value;touch();}),field(shortName+'说明',entry.description,value=>{entry.description=value;touch();},{large:true}),picker('这项说明目前有多确定',[['known','已知'],['assumed','目前的假设'],['unresolved','还没弄清楚'],['refuted','已否定']],entry.state,value=>{entry.state=value;touch();}));
    if(kind==='relations')card.append(picker('哪个对象',objects(),entry.subjectId,value=>{entry.subjectId=value;touch();}),picker('和哪个对象有关',objects(),entry.objectId,value=>{entry.objectId=value;touch();}),field('它们是什么关系',entry.predicate,value=>{entry.predicate=value;touch();}));
    if(kind==='objects')card.append(picker('它是哪个对象的一部分',[['','独立对象'],...objects().filter(([id])=>id!==entry.id)],entry.parentId||'',value=>{if(value)entry.parentId=value;else delete entry.parentId;touch();}));
    if(kind==='quantities'||kind==='defects')card.append(picker('涉及哪些对象',objects(),entry.subjectIds||[],value=>{entry.subjectIds=value;touch();},true));
    if(kind==='quantities')card.append(picker('以哪些对象为基准',objects(),entry.referenceIds||[],value=>{entry.referenceIds=value;touch();},true),picker('这项量测在描述哪个关系',[['','没有指定关系'],...draft.relations.map(r=>[r.id,r.name])],entry.relationId||'',value=>{if(value)entry.relationId=value;else delete entry.relationId;touch();}),field('量测单位',entry.unit,value=>{entry.unit=value;touch();}));
    if(kind==='defects')card.append(picker('依据哪些量测',draft.quantities.map(q=>[q.id,q.name]),entry.quantityIds||[],value=>{entry.quantityIds=value;touch();},true),picker('涉及哪些关系',draft.relations.map(r=>[r.id,r.name]),entry.relationIds||[],value=>{entry.relationIds=value;touch();},true));
    if(kind==='conditions'||kind==='questions')card.append(picker('这项说明和哪些内容有关',understandingEntries(draft).filter(e=>e.id!==entry.id).map(e=>[e.id,e.name]),entry.aboutIds||[],value=>{entry.aboutIds=value;touch();},true));
    if(kind==='conditions'){const check=el('input'),row=el('label','验收时需要有这种情况的样本');check.type='checkbox';check.checked=!!entry.requiredForAcceptance;check.onchange=()=>{entry.requiredForAcceptance=check.checked;touch();};row.prepend(check);card.append(row);}
    card.append(button('移除此项',()=>{draft[kind]=draft[kind].filter(e=>e!==entry);}));group.append(card);
   }
   group.append(button('新增'+shortName,()=>draft[kind].push({id:crypto.randomUUID(),name:'',description:'',state:'unresolved',sourceIds:[sourceId],...(['quantities','defects'].includes(kind)?{subjectIds:[],referenceIds:[],relationIds:[],quantityIds:[]}:{}),...(['conditions','questions'].includes(kind)?{aboutIds:[]}:{}),...(kind==='conditions'?{requiredForAcceptance:false}:{})})));form.append(group);
  }
  form.append(field('为什么这样修改',state.reason||'',value=>state.reason=value,{large:true}));const save=el('button','保存草案，接着核对','primary'),footer=el('div',undefined,'understanding-editor-actions');save.type='submit';footer.append(save,button('取消编辑',()=>{state.editing=false;delete state.draft;delete state.reason;delete state.editSourceId;}));form.append(footer);
  form.onsubmit=event=>{event.preventDefault();action(()=>{const used=draft.sources.filter(s=>s.id!==sourceId);source.text=[draft.goal,...understandingEntries(draft).filter(e=>e.sourceIds.includes(sourceId)).map(e=>e.name+'：'+e.description),state.reason||''].join('\n');used.push(source);draft.sources=used;if(!draft.sources.length)draft.sources=[source];p.proposeUnderstanding(draft,{expectedRevision:state.baseRevision,reason:state.reason||'人类补充检测含义',actor:'human'});state.editing=false;delete state.draft;delete state.reason;delete state.editSourceId;});};return form;
 }
}