import {buildDiscussionLedger} from './understanding-discussion-ledger.js';
import {understandingState} from './project-understanding.js';
import {readCanvasConsultations,parseTimingAnswerMs} from './canvas-consultations.js';

const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
const btn=(label,fn,cls='')=>{const b=el('button',label,cls);b.type='button';b.onclick=fn;return b;};

function chipState(doc,itemsInUndiscussed,itemsInDiscussion,itemsInDiscussed,kind){
 const hasUndiscussed=itemsInUndiscussed.some(i=>i.kind===kind);
 const hasDiscussion=itemsInDiscussion.some(i=>i.kind===kind);
 const hasDiscussed=itemsInDiscussed.some(i=>i.kind===kind);
 if(kind==='objects'){
  const objDone=itemsInDiscussed.some(i=>i.kind==='objects'||i.kind==='relations');
  const objMiss=itemsInUndiscussed.some(i=>i.kind==='objects'||i.kind==='relations');
  const objWait=itemsInDiscussion.some(i=>i.kind==='objects'||i.kind==='relations');
  if(!objMiss&&objDone&&!objWait)return {state:'ok',badge:'已定'};
  if(objWait||objDone)return {state:'pending',badge:objMiss?'待齐':'待定'};
  return {state:'missing',badge:'未定'};
 }
 if(!hasUndiscussed&&(hasDiscussed||doc?.goal))return {state:hasDiscussion?'pending':'ok',badge:hasDiscussion?'待定':'已定'};
 if(hasDiscussion||hasDiscussed)return {state:'pending',badge:hasUndiscussed?'有缺口':'待定'};
 return {state:'missing',badge:'未定'};
}

function collectPendingConsultations(project){
 let cards=[];
 try{cards=readCanvasConsultations(project)?.cards||[];}catch{return [];}
 const out=[];
 for(const card of cards){
  for(const q of card.questions||[]){
   if(q.status==='APPLIED')continue;
   out.push({boardId:card.boardId,cardId:card.cardId,sourceId:card.sourceId,sourceName:card.sourceName,question:q});
  }
 }
 return out;
}

function findCardSpace(project,boardId,cardId){
 const board=(project.data.visualInquiry?.boards||[]).find(b=>b.id===boardId);
 return board?.projectSpaces?.cards?.find(c=>c.id===cardId)||null;
}

export function mainOntologySignature(project,expanded=false){
 const s=understandingState(project);
 const pending=project.data.pendingPurposeScheme;
 let consultKey=[];
 try{consultKey=(readCanvasConsultations(project)?.cards||[]).map(c=>[c.cardId,c.questions.map(q=>[q.id,q.status,q.answer?.at])]);}catch{}
 return JSON.stringify([
  project.epoch,
  s.changeRevision,s.revision,s.current?.id,s.pending?.id,
  project.purposeScheme?.id,pending?.proposalId,pending?.compilation?.schemeFingerprint,
  (project.data.images||[]).length,(project.data.datasetExecutions||[]).length,
  (project.data.workflow?.checks||[]).length,(project.data.workflow?.parts||[]).length,
  consultKey,expanded
 ]);
}

export function renderMainOntologyHub({
 host,
 project,
 view,
 visible=true,
 state={expandedConsultations:false},
 onOpenUnderstanding,
 onConfirmUnderstanding,
 onOpenConsultation,
 onAnswerConsultation,
 onApplyTiming,
 onSendConsultationToAgent,
 onDiscussTopic,
 onOpenSchemeDialog,
 onAdoptScheme
}={}){
 if(!host)return false;
 if(!visible||!project?.workflow){
  if(!host.hidden)host.hidden=true;
  if(host.dataset.signature!=='hidden'){host.replaceChildren();host.dataset.signature='hidden';}
  return false;
 }
 host.hidden=false;
 const sig=mainOntologySignature(project,!!state.expandedConsultations);
 if(host.dataset.signature===sig)return true;
 host.dataset.signature=sig;

 const ledger=buildDiscussionLedger(project);
 const uState=understandingState(project);
 const consultations=collectPendingConsultations(project);
 const pendingProposal=project.data.pendingPurposeScheme||null;
 const waitingCount=consultations.length+(uState.pending?1:0)+(pendingProposal?1:0);
 host.dataset.hasPending=waitingCount>0?'1':'0';
 host.replaceChildren();

 // Row 1: Core Project Ontology Bar (Always visible on main screen)
 const ontologyRow=el('div',undefined,'main-ontology-row');
 const titleBox=el('div',undefined,'main-ontology-identity');
 const coreBtn=btn('项目本体',()=>onOpenUnderstanding?.(),'main-ontology-brand');
 coreBtn.title='打开项目本体（共同理解）：看清已讨论与还没讨论项目';
 const statusBadge=el('span',
  uState.pending
   ?`本体草案待核对（未定 ${ledger.counts.undiscussed}）`
   :uState.current
    ?`已核对第 ${uState.revision} 版${ledger.counts.undiscussed?` · 待讨论 ${ledger.counts.undiscussed}`:''}`
    :`尚未定版 · 未讨论 ${ledger.counts.undiscussed} 项`,
  'main-ontology-state '+(uState.pending?'is-pending':uState.current&&!ledger.counts.undiscussed?'is-ok':'is-missing')
 );
 titleBox.append(coreBtn,statusBadge);

 const chips=el('nav',undefined,'main-ontology-chips');
 chips.setAttribute('aria-label','本体五大核心维度');
 for(const [kind,label] of [['goal','目标'],['objects','对象与关系'],['defects','缺陷分类'],['quantities','量测门槛'],['conditions','节拍与条件']]){
  const c=chipState(ledger.doc,ledger.undiscussed,ledger.inDiscussion,ledger.discussed,kind);
  const chip=btn('',()=>onOpenUnderstanding?.(kind),`main-ontology-chip is-${c.state}`);
  chip.append(el('span',label),el('b',c.badge));
  chip.title=`点击打开「项目本体」检视「${label}」目前进度`;
  chips.append(chip);
 }

 const actions=el('div',undefined,'main-ontology-actions');
 if(uState.pending){
  actions.append(btn('确认本体草案',()=>onConfirmUnderstanding?.(uState.pending.id),'main-ontology-cta is-confirm'));
 }
 actions.append(btn(ledger.counts.undiscussed?`打开本体讨论（缺 ${ledger.counts.undiscussed}）`:'打开本体面板',()=>onOpenUnderstanding?.(),'main-ontology-open'));
 ontologyRow.append(titleBox,chips,actions);
 host.append(ontologyRow);

 // Row 2: Main-Screen Consultations & Pending Reviews (immediately actionable)
 const inboxItems=[];
 for(const c of consultations){
  const q=c.question,space=findCardSpace(project,c.boardId,c.cardId);
  const parsedMs=(q.path?.startsWith('execution.timingRequirement')||q.id?.startsWith('TIMING_'))&&q.answer?parseTimingAnswerMs(q.answer.answer):null;
  let tag='待咨询',text=q.question,actionButtons=[];
  if(q.status==='SOURCE_REBIND_REQUIRED'){
   tag='需修正来源';
   text=`图像源「${c.sourceName||'待检图集'}」需要重新关联，原问题：${q.question}`;
   actionButtons.push(btn('前往待咨询修正',()=>onOpenConsultation?.()));
  }else if(q.status==='WAITING_FOR_HUMAN'){
   tag='待你回答';
   text=`${c.sourceName?`[${c.sourceName}] `:''}${q.question}`;
   if(space)actionButtons.push(btn('立即回答',()=>onAnswerConsultation?.(space,q),'is-primary'));
   actionButtons.push(btn('与 Agent 讨论',()=>onDiscussTopic?.(`关于待咨询问题「${q.question}」（图像源：${c.sourceName||c.sourceId}），请先说明选项与影响，再帮我确定答案。`)));
  }else{
   tag='回答待套用';
   text=`「${q.answer?.answer||''}」← ${q.question}`;
   if(space&&parsedMs)actionButtons.push(btn(`套用规格（${parsedMs} ms）`,()=>onApplyTiming?.(space,q),'is-primary'));
   if(space)actionButtons.push(btn('交给 Agent 核对',()=>onSendConsultationToAgent?.(space,q)));
   else actionButtons.push(btn('打开待咨询',()=>onOpenConsultation?.()));
  }
  inboxItems.push({kind:'consultation',tag,text,actionButtons});
 }
 if(uState.pending){
  inboxItems.push({
   kind:'understanding',
   tag:'本体待确认',
   text:`${uState.pending.reason||'Agent 已整理本体共同理解草案'}（待人类点确认生效）`,
   actionButtons:[
    btn('确认并定版',()=>onConfirmUnderstanding?.(uState.pending.id),'is-primary'),
    btn('查看差异',()=>onOpenUnderstanding?.())
   ]
  });
 }
 if(pendingProposal){
  const fp=pendingProposal.compilation?.schemeFingerprint?.slice(0,12)||'候选';
  inboxItems.push({
   kind:'scheme',
   tag:'候选方案待审',
   text:`指纹 ${fp} · 正式方案尚未替换`,
   actionButtons:[
    btn('采用候选方案',()=>onAdoptScheme?.(pendingProposal.proposalId),'is-primary'),
    btn('查看方案细节',()=>onOpenSchemeDialog?.())
   ]
  });
 }

 if(inboxItems.length){
  const box=el('div',undefined,'main-consultation-strip');
  const limit=state.expandedConsultations?inboxItems.length:2;
  for(const item of inboxItems.slice(0,limit)){
   const row=el('div',undefined,'main-consultation-row is-'+item.kind);
   const msg=el('div',undefined,'main-consultation-copy');
   msg.append(el('span',item.tag,'main-consultation-tag'),el('span',item.text,'main-consultation-text'));
   const btns=el('div',undefined,'main-consultation-buttons');
   for(const b of item.actionButtons)btns.append(b);
   row.append(msg,btns);
   box.append(row);
  }
  if(inboxItems.length>2){
   const more=btn(state.expandedConsultations?'收合部分待办':`展开其余 ${inboxItems.length-2} 项待咨询／待确认`,()=>{state.expandedConsultations=!state.expandedConsultations;host.dataset.signature='';renderMainOntologyHub({host,project,view,visible,state,onOpenUnderstanding,onConfirmUnderstanding,onOpenConsultation,onAnswerConsultation,onApplyTiming,onSendConsultationToAgent,onDiscussTopic,onOpenSchemeDialog,onAdoptScheme});},'main-consultation-more');
   box.append(more);
  }
  host.append(box);
 }
 return true;
}
