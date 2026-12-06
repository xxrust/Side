import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {IssueBook, issueToolCall} from '../src/v2/issue-book.js';
import {SessionStore} from '../src/v2/session-store.js';
import {IssuePanel} from '../src/v2/issue-panel.js';
import {VisionStage} from '../src/v2/vision-stage.js';
import {GhosttyPane} from '../src/v2/ghostty-pane.js';

const jpeg = 'data:image/jpeg;base64,/9j/2Q==';
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
function project() {
  const store = new SessionStore();
  store.project.data.images = [...'ABCDEF'].map(id => ({id, name: id + '.bmp', width: 100, height: 80, revision: 1}));
  store.project.data.activeId = 'A';
  store.project.data.purposeScheme = {operatorGraph: {nodes: [{id: 'edge', title: '左边界', parameters: {min: 2}}], edges: []}};
  store.activeStepNodeId = 'edge';
  return store;
}
function ui(t) {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<main tabindex="0"><div></div></main>');
  const previous = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = previous; window.close(); });
  window.HTMLDialogElement.prototype.showModal = function() { this.open = true; };
  window.HTMLDialogElement.prototype.close = function() { this.open = false; };
  const store = project();
  const stage = Object.assign(Object.create(VisionStage.prototype), {
    store, root: document.querySelector('main'), canvasWrap: document.querySelector('main div'), paint() {},
    _syncTelemetryButtons() {}, _renderHud() {}, onRequestFocusTerminal() { throw Error('unexpected terminal focus'); },
  });
  const send = t.mock.fn(async () => {});
  const panel = new IssuePanel(stage, send);
  stage.issuePanel = panel;
  panel.snapshot = () => jpeg;
  const key = (key, extra) => stage.handleStageKeydown({key, preventDefault() {}, ...extra});
  const byText = (parent, text) => [...parent.querySelectorAll('button')].find(b => b.textContent.includes(text));
  return {store, stage, panel, key, byText, send, window};
}

test('M toggles only this image, Escape respects drawing/list/selection/discard, and Y clears only the draft', t => {
  const {store, stage, panel, key, byText, window} = ui(t);
  store.issues.captureQuestion('原先的问题', store.activeImage(), 'edge');
  assert.equal(key('m'), true);
  assert.equal(key('m', {repeat:true}), true);
  key('】'); key('m'); key(']'); key('m');
  assert.deepEqual(store.issues.data.draft.map(c => c.imageId), ['A','B','C']);
  key('m');
  assert.deepEqual(store.issues.data.draft.map(c => c.imageId), ['A','B']);
  byText(panel.strip, '已标记').click();
  assert.ok(panel.expanded);
  stage.draft = {kind:'polyline', vertices:[]};
  key('Escape');
  assert.equal(stage.draft, null);
  assert.equal(panel.expanded, true);
  key('Escape');
  assert.equal(panel.expanded, false);
  stage.selectedMarkId = 'mark';
  key('Escape');
  assert.equal(stage.selectedMarkId, null);
  assert.equal(panel.dialog.open, false);
  key('Enter');
  assert.equal(panel.mode, 'group');
  panel.dialog.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
  key('Escape');
  assert.equal(panel.mode, 'discard');
  panel.dialog.dispatchEvent(new window.KeyboardEvent('keydown', {key:'n'}));
  assert.equal(store.issues.data.draft.length, 2);
  key('Escape');
  panel.dialog.dispatchEvent(new window.KeyboardEvent('keydown', {key:'y'}));
  assert.equal(store.issues.data.draft.length, 0);
  assert.equal(store.issues.data.groups.length, 1);
  assert.equal(panel.strip.hidden, true);
});

test('A/B historical questions, CDE to A, versioned references, on-demand evidence and separate human review', async t => {
  const {store, panel, key, byText, send} = ui(t);
  const book = store.issues;
  const mark = store.addHumanMark('A', {kind:'line',ends:[{x:2,y:1},{x:3,y:8}]});
  const A = book.captureQuestion('左边界为何选错', store.activeImage(), 'edge', {preview:jpeg});
  const reviewPreview = 'data:image/jpeg;base64,/9gB/9k=';
  book.review(A.id, A.cases[0].id, 'fixed', () => reviewPreview);
  const observation = {group_id:A.id, case_id:A.cases[0].id};
  const before = await issueToolCall(store, 'read_issue_case', {...observation, view:'before'});
  const after = await issueToolCall(store, 'read_issue_case', {...observation, view:'after'});
  assert.equal(before.content[0].data, jpeg.split(',')[1]);
  assert.equal(after.content[0].data, reviewPreview.split(',')[1]);
  const metadata = JSON.parse((await issueToolCall(store,'read_issue_case',observation)).content[0].text);
  assert.equal(metadata.review.afterPreview,true);
  assert.equal(metadata.review.after,undefined);
  store.selectImage('B');
  const B = book.captureQuestion('亮带面积偏小', store.activeImage(), null);
  store.project.purposeScheme.operatorGraph.nodes[0].parameters.min = 4;
  for (const image of 'CDE') { store.selectImage(image); key('m'); }
  key('Enter');
  const choice = [...panel.dialog.querySelectorAll('label')].find(label => label.textContent.includes(A.title));
  assert.ok(choice);
  choice.querySelector('input').click();
  byText(panel.dialog, '交给 Agent').click();
  await nextTurn();
  assert.equal(send.mock.callCount(), 1);
  const [prompt] = send.mock.calls[0].arguments;
  assert.ok(prompt.includes(A.id));
  assert.doesNotMatch(prompt, /base64|bmp|data:image/);
  assert.equal(A.tasks[0].delivery, 'sent');
  assert.equal(book.data.draft.length, 0);
  assert.equal(B.cases.length, 1);
  assert.equal(A.cases.length, 4);
  assert.notEqual(A.cases[0].schemeAtMark,A.cases[1].schemeAtMark);
  const args = {group_id:A.id, task_id:A.tasks[0].id};
  assert.deepEqual(book.read({...args,limit:2}).cases.map(c=>c.image), ['C.bmp','D.bmp']);
  assert.deepEqual(book.read({...args,offset:2}).cases.map(c=>[c.image,c.role,c.review]), [
    ['E.bmp','new','unreviewed'],['A.bmp','historical','fixed'],
  ]);
  const cArgs = {...args, case_id:A.cases[1].id};
  await issueToolCall(store,'report_issue_case',{...cArgs,title:'未焊件左边界选错',assessment:'insufficient',evidence:'只有现象标记，正确线位置待标定。'});
  assert.equal(A.title,'未焊件左边界选错');
  assert.equal(A.cases[1].review,null);
  assert.equal(A.tasks[0].findings[cArgs.case_id].assessment,'insufficient');
  assert.equal((await issueToolCall(store,'read_issue_case',{...cArgs,view:'before'})).content[0].data,jpeg.split(',')[1]);
  assert.equal((await issueToolCall(store,'read_issue_case',{...cArgs})).content.length,1);
  store.deleteHumanMark('A',mark.id);
  assert.equal(A.cases[0].marks[0].number,mark.number);
  panel.history(A.id);
  byText(panel.dialog,'C.bmp').click();
  assert.equal(store.activeImage().id,'C');
  byText(panel.strip,'仍有问题').click();
  assert.equal(A.cases[1].review.status,'still-wrong');
  byText(panel.strip,'下一例').click();
  assert.equal(store.activeImage().id,'D');
  panel.history(A.id);
  byText(panel.dialog,'将仍有问题').click();
  await nextTurn();
  assert.equal(A.tasks.length,2);
  assert.deepEqual(A.tasks[1].cases,[A.cases[1].id]);
});

test('failed delivery stays retryable and resends the same small task without duplicating a group', async t => {
  const {panel,key,byText,send,store} = ui(t);
  send.mock.mockImplementationOnce(async()=>{throw Error('测试中终端未启动');});
  key('m'); key('Enter');
  panel.dialog.querySelector('textarea').value='亮边偏移';
  byText(panel.dialog,'交给 Agent').click();
  await nextTurn();
  const group=store.issues.data.groups[0];
  assert.equal(group.tasks[0].delivery,'pending');
  assert.match(panel.dialog.textContent,/测试中终端未启动/);
  byText(panel.dialog,'发送待提交').click();
  await nextTurn();
  assert.equal(group.tasks[0].delivery,'sent');
  assert.equal(group.cases.length,1);
  assert.equal(group.tasks.length,1);
  assert.deepEqual(send.mock.calls[0].arguments,send.mock.calls[1].arguments);
});

test('queued writes restore the correct per-project draft and case with immutable preview, including after a failed write', async () => {
  const store=project(), disk=new Map(), assets=new Map();
  let fail=true;
  const io={
    read: async p=>structuredClone(disk.get(p)),
    save: async ({project,previous,book,previews})=>{
      await nextTurn();
      if(fail)throw Error('disk busy');
      assert.equal(previous,disk.get(project)?.revision||0);
      disk.set(project,structuredClone(book));
      for(const [id,src] of Object.entries(previews))assets.set(id,src);
    },
    preview:async(p,id)=>'data:image/jpeg;base64,'+assets.get(id),
  };
  const book=new IssueBook(store,io);
  await book.load('alpha');
  book.toggle(store.activeImage(),'edge',()=>jpeg);
  await assert.rejects(book.flush(),/disk busy/);
  fail=false;
  store.selectImage('C'); book.toggle(store.activeImage(),null,()=>jpeg);
  const {group}=book.submit(null,'选边');
  store.selectImage('F'); book.toggle(store.activeImage(),null,()=>jpeg);
  await book.flush();
  const restored=new IssueBook(store,io); await restored.load('alpha');
  assert.deepEqual(restored.data, book.data);
  assert.equal(await restored.preview(group.cases[0]),jpeg);
  assert.ok(!JSON.stringify(restored.data).includes('base64'));
  const other=new IssueBook(store,io); await other.load('beta');
  assert.equal(other.data.groups.length,0);
});

test('a quoted user question creates a distinct historical issue and requests an Agent title for that turn', () => {
  const store=project(), panel={snapshot:()=>jpeg};
  const writes=[];
  const pane=Object.assign(Object.create(GhosttyPane.prototype),{store,pty:{agentProfile:'codex'},_writePty:s=>writes.push(s),
    _renderDock(){},ptyDraftLine:'@img:A.bmp 为什么左边界选错'});
  pane.rememberIssueQuote('@img:A.bmp',panel);
  const previous=globalThis.isTauri;globalThis.isTauri=true;
  try {pane._handleTerminalInput('\r');}
  finally {globalThis.isTauri=previous;}
  assert.equal(store.issues.data.groups.length,1);
  assert.equal(store.issues.data.groups[0].question,'为什么左边界选错');
  assert.ok(writes[0].includes(store.issues.data.groups[0].id));
  assert.equal(writes[1],'\r');
});

test('new cases from a later task never appear in an already submitted batch', ()=>{
  const store=project(), book=store.issues;
  store.selectImage('A');book.toggle(store.activeImage(),null);
  const first=book.submit(null,'问题 A');
  store.selectImage('C');book.toggle(store.activeImage(),null);book.submit(first.group.id);
  assert.equal(book.read({group_id:first.group.id,task_id:first.task.id}).total,1);
  assert.throws(()=>book.report({group_id:first.group.id,task_id:first.task.id,case_id:first.group.cases[1].id,evidence:'test',assessment:'supports'}),/不匹配/);
});

test('explicit group verification runs each unique image once, preserves canvas selection, and keeps human verdicts independent', async t => {
  const store=project(), book=store.issues;
  book.toggle(store.activeImage(),'edge');
  const {group}=book.submit(null,'边缘');
  store.selectImage('B'); book.toggle(store.activeImage(),'edge'); book.submit(group.id);
  store.selectImage('A'); book.toggle(store.activeImage(),null); book.submit(group.id);
  store.selectImage('F');
  const run=t.mock.method(store,'runInspection', async()=>({ok:true}));
  const progress=t.mock.fn();
  const result=await book.verify(group,new AbortController().signal,progress);
  assert.deepEqual(result,{done:2,total:2});
  assert.deepEqual(run.mock.calls.map(c=>c.arguments),['A','B'].map(imageId=>['current',{imageId,diagnostics:true,preserveView:true}]));
  assert.equal(store.activeImage().id,'F');
  assert.ok(group.cases.every(c=>c.latestCheck?.scheme && c.review===null));
  const stop=new AbortController();
  run.mock.mockImplementation(async()=>{stop.abort();return {ok:true};});
  assert.deepEqual(await book.verify(group,stop.signal,progress),{done:1,total:2});
});

test('each case requests original-pixel ROI by its saved geometry, independently of edits or the active image', async t=>{
  const store=project(), book=store.issues;
  const original=store.addHumanMark('A',{kind:'line',ends:[{x:4,y:5},{x:7,y:11}]});
  book.toggle(store.activeImage(),'edge');const {group}=book.submit(null,'选线');
  store.deleteHumanMark('A',original.id);store.selectImage('B');
  const read=t.mock.method(store,'materializeVisualRef',async()=>({content:[]}));
  const args={group_id:group.id,case_id:group.cases[0].id,view:'roi',mark_number:original.number};
  await issueToolCall(store,'read_issue_case',args);
  assert.deepEqual(read.mock.calls[0].arguments[0],{image_id:'A'});
  assert.deepEqual(read.mock.calls[0].arguments[1][0].geometry,original.geometry);
  await assert.rejects(issueToolCall(store,'read_issue_case',{...args,mark_number:33}),/未记录/);
});

test('task sender waits for native PTY write, never sends to a shell, and leaves an unfinished prompt intact', async t=>{
  const oldWindow=globalThis.window, oldTauri=globalThis.isTauri;
  const invoke=t.mock.fn(async()=>{});
  globalThis.window={__TAURI_INTERNALS__:{invoke}};globalThis.isTauri=true;
  t.after(()=>{globalThis.window=oldWindow;globalThis.isTauri=oldTauri;});
  const pane=Object.assign(Object.create(GhosttyPane.prototype),{store:{projectPath:'P',agentCwd:'P'},ptyDraftLine:'',
    pty:{id:'test',projectPath:'P',agentProfile:null,writes:Promise.resolve()},_renderDock(){}});
  await assert.rejects(pane.sendIssueTask('工单'),/Agent 终端/);
  pane.pty.agentProfile='codex';pane.ptyDraftLine='正在输入';
  await assert.rejects(pane.sendIssueTask('工单'),/编辑/);
  pane.ptyDraftLine='';await pane.sendIssueTask('工单');
  assert.equal(invoke.mock.callCount(),1);
  const [command,payload]=invoke.mock.calls[0].arguments;
  assert.equal(command,'ghostty_pty_write');
  assert.equal(Buffer.from(payload.dataBase64,'base64').toString(),'\x1b[200~工单\x1b[201~\r');
  invoke.mock.mockImplementation(async()=>{throw Error('closed');});
  await assert.rejects(pane.sendIssueTask('工单'),/closed/);
});
