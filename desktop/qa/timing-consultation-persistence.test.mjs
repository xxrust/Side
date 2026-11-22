import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {Workspace} from '../src/workspace.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';
import {AppSession,compactSessionProject} from '../src/app-session.js';
const {createHarness}=createRequire(import.meta.url)('./workflow-ui-harness.cjs');

// An empty teaching workspace exercises requirement persistence without using
// a user's project, an external snapshot, or fabricated execution results.
function scheme(id='timing-qa'){
 const evidence=[{nodeId:'measure',artifactId:'overlay'}];
 return {id,execution:{unit:'workpiece',dataContracts:'legacy',inputSlots:[{id:'image',required:true}]},
  operatorGraph:{nodes:[{id:'measure',title:'教学节点',code:'result={"valid":True,"ok":True}',expected_outputs:[{id:'overlay',type:'image',role:'result'}],justification:{tool:{reason:'持久化测试，没有执行此算法',expectedEvidence:[{kind:'artifact',type:'image',id:'overlay'}]},parameters:[],boundaries:[{condition:'需有图像',check:{kind:'artifact',type:'image',id:'overlay'},onFailure:'UNKNOWN'}]}}],edges:[]},
  metricBindings:[{metric:'ok',nodeId:'measure',path:'ok'}],
  classificationSpec:{schema:'agentcv-classification-spec-1',id:'timing-classes',provenance:[{type:'human',status:'confirmed',ref:'QA requirement, not an industrial limit'}],categories:[{id:'GOOD',label:'良品',quality:'good',evidence},{id:'UNKNOWN',label:'待定',quality:'undetermined',evidence}],metrics:[{id:'ok',type:'boolean'}],rules:[{id:'good',categoryId:'GOOD',when:{metric:'ok',equals:true},evidence}],coverage:{policy:'fallback',fallbackCategoryId:'UNKNOWN'},missing:{NOT_FOUND:'UNKNOWN',MISSING:'UNKNOWN',SKIPPED:'UNKNOWN'},conflicts:{mode:'priority',priority:['good']},aggregation:{mode:'priority',priority:['UNKNOWN','GOOD']},fault:{exit:'FAULT'}}};
}
function setup(p=new Workspace()){
 p.setPurposeScheme(scheme());const board=p.ensureProjectCanvas(),source=board.projectSpaces.sources[0],card=board.projectSpaces.cards.find(c=>c.kind==='consultation');
 return {p,board,source,card};
}
function answerAndApply({p,board,card}){
 const answer=p.answerCanvasQuestion(board.id,card.id,{questionId:'TIMING_REQUIREMENT_MISSING',answer:'允许耗时500ms'});
 p.applyCanvasConsultation({boardId:board.id,cardId:card.id,questionId:answer.questionId,answerAt:answer.at,expectedSchemeFingerprint:schemeFingerprint(p.purposeScheme),patch:{'execution.timingRequirement':{maxUnitMs:500}},reason:'QA explicit human answer'});
 return answer;
}
const timingQuestion=ctx=>ctx.p.readCanvasConsultations({boardId:ctx.board.id,cardId:ctx.card.id}).cards[0].questions.find(q=>q.id==='TIMING_REQUIREMENT_MISSING');

test('algorithm replacement and a new scheme ID retain the sourced time limit and its applied answer',()=>{
 const ctx=setup();answerAndApply(ctx);const original=structuredClone(ctx.p.purposeScheme.execution.timingRequirement),candidate=scheme('new-algorithm');
 ctx.p.setPurposeScheme(candidate);
 assert.deepEqual(ctx.p.purposeScheme.execution.timingRequirement,original);
 assert.equal(candidate.execution.timingRequirement,undefined,'do not mutate the caller candidate');
 assert.equal(timingQuestion(ctx).status,'APPLIED');
 assert.equal(timingQuestion(ctx).stillAsked,false);
});

test('Agent proposals retain the time requirement before review and after adoption, with matching fingerprints',()=>{
 const ctx=setup();answerAndApply(ctx);const proposed=ctx.p.setPurposeScheme(scheme('agent-revision'),{actor:'agent'});
 assert.equal(ctx.p.purposeScheme.id,'timing-qa');
 assert.equal(ctx.p.data.pendingPurposeScheme.scheme.execution.timingRequirement?.maxUnitMs,500);
 const adopted=ctx.p.adoptPurposeSchemeProposal(proposed.proposalId);
 assert.equal(adopted.schemeFingerprint,proposed.schemeFingerprint);
 assert.equal(ctx.p.purposeScheme.execution.timingRequirement.maxUnitMs,500);
 assert.equal(timingQuestion(ctx).status,'APPLIED');
});

test('explicitly changing or clearing the limit requires recheck, while a different execution unit does not inherit it',()=>{
 const ctx=setup();answerAndApply(ctx);const changed=scheme();changed.execution.timingRequirement={maxUnitMs:250,provenance:{type:'human',status:'confirmed',ref:'QA changed requirement'}};ctx.p.setPurposeScheme(changed);
 assert.equal(timingQuestion(ctx).status,'RECHECK_REQUIRED');
 const cleared=scheme();cleared.execution.timingRequirement=null;ctx.p.setPurposeScheme(cleared);
 assert.equal(ctx.p.purposeScheme.execution.timingRequirement,null);
 assert.equal(timingQuestion(ctx).stillAsked,true);
 ctx.p.setPurposeScheme({id:'different-mode',operatorGraph:{nodes:[],edges:[]}});
 assert.equal(ctx.p.purposeScheme.execution,undefined);
});

test('answer and receipt survive a real session file, compact recovery, reload, and another algorithm revision',async()=>{
 const ctx=setup();answerAndApply(ctx);ctx.p.setPurposeScheme(scheme('before-exit'));
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentcv-timing-recovery-')),file=path.join(dir,'session.json');
 const store={async read(){try{return await fs.readFile(file,'utf8')}catch(e){if(e.code==='ENOENT')return null;throw e}},write:text=>fs.writeFile(file,text)};
 try{
  const session=new AppSession({store,capture:()=>({project:compactSessionProject(ctx.p.data),ui:{page:6},dirty:true}),restore:()=>{}});await session.ready;await session.flush();
  const restored=new Workspace(),reopened=new AppSession({store,capture:()=>null,restore:value=>restored.load(value.project,()=>assert.fail('empty workspace has no image to decode'))});await reopened.ready;
  assert.equal(reopened.blocked,false);restored.setPurposeScheme(scheme('after-restart'));
  assert.equal(restored.purposeScheme.execution.timingRequirement.maxUnitMs,500);
  assert.equal(timingQuestion({...ctx,p:restored}).status,'APPLIED');
  assert.equal(restored.canvasInspectionContext(ctx.source.id).questions.some(q=>q.id==='TIMING_REQUIREMENT_MISSING'),false);
 }finally{await fs.rm(dir,{recursive:true,force:true})}
});

test('the actual answer dialog persists its applied requirement before closing, without requiring an Agent connection',async()=>{
 const h=await createHarness(),dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentcv-timing-dialog-')),file=path.join(dir,'saved-project.json');
 try{
  const ctx=setup(h.api.project),cards=h.api.inquiryView.projectCards;h.api.inquiryView.boardId=ctx.board.id;
  let writes=0;h.api.inquiryView.onSaveConsultation=async()=>{await fs.writeFile(file,ctx.p.serialize());writes++};
  h.api.inquiryView.sendCanvasConsultation=()=>assert.fail('an explicit number does not need an Agent');
  cards.answerQuestion(ctx.card,ctx.p.canvasInspectionContext(ctx.source.id).questions.find(q=>q.id==='TIMING_REQUIREMENT_MISSING'));
  const dialog=h.w.document.querySelector('dialog[open]'),form=dialog.querySelector('form');dialog.querySelector('textarea').value='允许耗时500ms';
  await form.onsubmit(new h.w.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(writes,1);assert.equal(dialog.open,false);
  const p=new Workspace();await p.load(JSON.parse(await fs.readFile(file,'utf8')),()=>assert.fail('no image decode'));
  assert.equal(timingQuestion({...ctx,p}).status,'APPLIED');assert.equal(p.purposeScheme.execution.timingRequirement.maxUnitMs,500);
  assert.deepEqual(h.errors,[]);
 }finally{h.close();await fs.rm(dir,{recursive:true,force:true})}
});

test('a disk save error keeps the answer dialog open for retry and never labels a failed save complete',async()=>{
 const h=await createHarness();try{
  const ctx=setup(h.api.project);h.api.inquiryView.boardId=ctx.board.id;h.api.inquiryView.onSaveConsultation=async()=>{throw Error('QA disk write failed')};
  h.api.inquiryView.projectCards.answerQuestion(ctx.card,ctx.p.canvasInspectionContext(ctx.source.id).questions.find(q=>q.id==='TIMING_REQUIREMENT_MISSING'));
  const dialog=h.w.document.querySelector('dialog[open]');dialog.querySelector('textarea').value='500ms';await dialog.querySelector('form').onsubmit(new h.w.Event('submit',{cancelable:true}));
  assert.equal(dialog.open,true);assert.match(dialog.textContent,/QA disk write failed/);
  h.api.inquiryView.onSaveConsultation=async()=>{};await dialog.querySelector('form').onsubmit(new h.w.Event('submit',{cancelable:true}));
  assert.equal(dialog.open,false);assert.equal(ctx.p.data.canvasConsultationApplications.length,1,'retry must not create another application receipt');
 }finally{h.close()}
});
