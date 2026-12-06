import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionStore} from '../src/v2/session-store.js';
import {inspectionReport} from '../src/v2/inspection-report.js';

const call = (store,name,args={}) => store._handleMcpRequest({method:'tools/call',params:{name,arguments:args}});
const result = reply => JSON.parse(reply.content[0].text);

test('agent runs a named workpiece once, preserves the viewport, and can read measurements without rerunning', async () => {
  const store = new SessionStore();
  store.project.data.images = [{id:'a',name:'first'},{id:'b',name:'second'}];
  store.project.data.activeId = 'a';
  let count = 0;
  store.runInspection = async (scope,options) => {
    ++count;
    assert.equal(scope,'current');
    assert.deepEqual(options,{preserveView:true,diagnostics:false,imageId:'b'});
    store.liveWorkpieceResults.set('b',{record:{at:'now',categoryId:'OK',timing:{totalMs:20}},
      runs:[{schemeNodeId:'measure',runId:'r',status:'SUCCEEDED',result:{px:12.4,pixels:[1,2]}}]});
    return {ok:true,scope};
  };
  const report = result(await call(store,'run_inspection',{image_id:'b'})).result;
  assert.deepEqual(report.nodes[0].result,{px:12.4});
  assert.equal(report.truncated,true);
  assert.equal(report.durationMs,20);
  assert.deepEqual(result(await call(store,'get_inspection_result',{image_id:'b',node_id:'measure'})),report);
  assert.equal(store.activeImage().id,'a');
  await assert.rejects(call(store,'run_inspection',{scope:'unknown'}));
  await assert.rejects(call(store,'run_inspection',{scope:'dataset',image_id:'b'}));
  await assert.rejects(call(store,'run_inspection',{image_id:'typo'}));
  assert.equal(count,1);
});

test('reading saved measurements respects the last run ids and reports missing history', async () => {
  const store = new SessionStore();
  store.project.data.images = [{id:'a',name:'first'}];
  await assert.rejects(call(store,'get_inspection_result'),/尚无/);
  store.project.data.datasetExecutions = [{id:'s',units:[{unitId:'a',imageIds:['a'],runIds:['new']}]}];
  store.project.data.algorithmRuns = ['old','new'].map(runId=>({runId,schemeNodeId:'m',result:{runId}}));
  assert.deepEqual(result(await call(store,'get_inspection_result')).nodes.map(r=>r.runId),['new']);
  const big = inspectionReport(store.activeImage(),null,[{result:{dataURL:'data:x',values:Array(10000).fill(99991)}}],null);
  assert.ok(big.truncated && big.nodes[0].result.values.length < 10000);
});

test('MCP save uses the current package or an explicit first destination without opening a picker', async () => {
  const store = new SessionStore();
  let dest;
  store.saveProject = async path => {dest=path;return {ok:true};};
  await assert.rejects(call(store,'save_project'),/绝对路径/);
  await call(store,'save_project',{path:'/tmp/new.agentcv'});
  assert.equal(dest,'/tmp/new.agentcv');
  store.projectPath='/tmp/current.agentcv';
  await assert.rejects(call(store,'save_project',{path:'/tmp/new.agentcv'}));
  await call(store,'save_project');
  assert.equal(dest,null);
});

test('L1 review identifies copied summaries and documentation edits preserve existing decisions', async () => {
  const store = new SessionStore();
  store.project.data.purposeScheme = {id:'s', operatorGraph:{nodes:[
    {id:'edge', title:'找边', documentation:'沿法线  扫描', justification:{tool:{reason:'沿法线 扫描'}}, code:'edge()', parameters:{limit:8}},
    {id:'sum', title:'汇总'},
  ]}};
  const review = async args => result(await call(store,'review_node_documentation',args));
  const savedRun = {runId:'r', schemeNodeId:'edge', result:{x:12}};
  store.project.data.algorithmRuns = [savedRun];
  store.project.stale = () => assert.fail('documentation invalidated execution');
  store.runInspection = () => assert.fail('documentation reran inspection');
  assert.deepEqual((await review()).map(n => n.finding), ['duplicates_summary','missing_documentation']);
  const documentation = '只取定位框右边内侧的向外亮跃迁；遮挡会使该跃迁消失。';
  const updated = await call(store,'set_node_documentation',{node_id:'edge',scheme_id:'s',documentation});
  assert.equal(result(updated).executionChanged,false);
  const [node] = await review({node_id:'edge'});
  assert.equal(node.documentation,documentation);
  assert.equal(node.finding,null);
  assert.equal(node.code,'edge()');
  assert.deepEqual(node.parameters,{limit:8});
  await call(store,'update_scheme_node',{node_id:'sum',documentation:'任一距离缺失时汇总为缺项。'});
  assert.equal(store.project.data.algorithmRuns[0],savedRun);
  assert.equal(store.project.dirty,true);
  await assert.rejects(call(store,'set_node_documentation',{node_id:'edge',scheme_id:'other',documentation}),/方案已切换/);
});

test('register_documentation_figure validates PNG bytes, deduplicates assets, and keeps runs intact', async () => {
  const store = new SessionStore();
  const savedRun = {runId:'r1', schemeNodeId:'edge', result:{x:12}};
  store.project.data.algorithmRuns = [savedRun];
  store.project.stale = () => assert.fail('figure registration invalidated execution');
  // Minimal valid 1x1 PNG bytes
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const first = result(await call(store, 'register_documentation_figure', {
    name: 'seed-original.png',
    caption: '  左侧原图搜索环  ',
    png_base64: pngBase64,
  }));
  assert.match(first.sha256, /^[a-f0-9]{64}$/);
  assert.equal(first.markdown, `![左侧原图搜索环](agentcv-figure:${first.sha256})`);
  assert.equal(store.project.data.resourceAssets.length, 1);
  assert.equal(store.project.data.resourceAssets[0].mime, 'image/png');
  const second = result(await call(store, 'register_documentation_figure', {
    name: 'seed-original.png',
    caption: '重复登记同一配图',
    png_base64: pngBase64,
  }));
  assert.equal(second.sha256, first.sha256);
  assert.equal(store.project.data.resourceAssets.length, 1);
  assert.equal(store.project.data.algorithmRuns[0], savedRun);
  await assert.rejects(call(store, 'register_documentation_figure', {name:'a.png', caption:'带]括号', png_base64:pngBase64}), /不能包含 \]/);
  await assert.rejects(call(store, 'register_documentation_figure', {name:'a.png', caption:'换行\n图注', png_base64:pngBase64}), /单行文字/);
  await assert.rejects(call(store, 'register_documentation_figure', {name:'a.png', caption:'坏编码', png_base64:'%%%'}), /base64/);
  await assert.rejects(call(store, 'register_documentation_figure', {name:'a.png', caption:'非PNG', png_base64:Buffer.from('not-a-png').toString('base64')}), /PNG/);
});

test('v2 ontology MCP supports incremental patch proposals, human confirmation, rejection, and context visibility', async () => {
  const store = new SessionStore();
  store.project.data.images = [{id: 'img1', name: 'sample.bmp', width: 200, height: 150}];
  store.project.data.activeId = 'img1';
  store.addHumanMark('img1', {kind: 'circle', center: {x: 80, y: 60}, r: 20}, '胶点A');
  await store.executeSlashCommand('/define');

  // Initial blank ontology is explicitly flagged as missing and exposes canvas marks
  const ctx0 = result(await call(store, 'get_project_context'));
  assert.equal(ctx0.directive, 'define');
  assert.equal(ctx0.ontologyMissing, true);
  assert.equal(ctx0.ontologyHasPending, false);
  const onto0 = result(await call(store, 'get_ontology'));
  assert.equal(onto0.missing, true);
  assert.equal(onto0.directive, 'define');
  assert.equal(onto0.canvasMarks.length, 1);
  assert.equal(onto0.canvasMarks[0].label, '胶点A');
  assert.ok(onto0.schemaHint);

  // Incremental patch creates pending proposal without requiring untouched arrays
  const prop1 = result(await call(store, 'propose_ontology', {
    reason: '首次整理目标与胶点对象',
    patch: {
      goal: '量测晶振胶点半径与位置偏移。',
      sources: [{id: 'src-1', kind: 'human', ref: '对话第1轮', text: '圆标注 #1 为胶点A'}],
      objects: [{id: 'obj_glue', name: '胶点A', description: '右上焊盘上的导电胶点', state: 'known', sourceIds: ['src-1']}],
      questions: [{id: 'q_limit', name: '公差上限', description: '待确认最大允许半径', state: 'unresolved', sourceIds: ['src-1'], aboutIds: ['obj_glue']}],
    },
  }));
  assert.equal(prop1.ok, true);
  assert.equal(prop1.baseRevision, 0);
  assert.equal(prop1.entryCount, 2);

  const exPending = store.ontologyExceptions();
  assert.equal(exPending.missing, false);
  assert.equal(exPending.hasPending, true);
  assert.equal(store.project.data.understanding.current, null);

  // Human confirms proposal -> promotes to rev.1
  const rev1 = store.confirmOntologyProposal(prop1.proposalId);
  assert.equal(rev1.revision, 1);
  assert.equal(store.ontologyExceptions().hasPending, false);

  // Second incremental patch adds a quantity and removes the resolved question
  const prop2 = result(await call(store, 'propose_ontology', {
    reason: '补充半径量测并关闭公差待决项',
    patch: {
      sources: [{id: 'src-2', kind: 'human', ref: '对话第2轮', text: '半径以像素报告'}],
      quantities: [{id: 'qty_r', name: '胶点半径', description: '等效圆半径', state: 'known', sourceIds: ['src-2'], subjectIds: ['obj_glue'], unit: 'px'}],
      remove_ids: ['q_limit'],
    },
  }));
  assert.equal(prop2.baseRevision, 1);
  assert.deepEqual(prop2.impact.added, ['qty_r']);
  assert.deepEqual(prop2.impact.removed, ['q_limit']);

  // Human rejects second proposal -> rev.1 remains intact and pending clears
  store.rejectOntologyProposal(prop2.proposalId, '先保留待决项');
  const ontoAfterReject = result(await call(store, 'get_ontology'));
  assert.equal(ontoAfterReject.revision, 1);
  assert.equal(ontoAfterReject.pending, null);
  assert.equal(ontoAfterReject.content.questions.length, 1);
  assert.equal(ontoAfterReject.content.quantities.length, 0);
});

test('propose_ontology advertises exact nested field schemas and aggregates all field-path errors in one call', async () => {
  const store = new SessionStore();
  const {tools} = await store._handleMcpRequest({method: 'tools/list'});
  const propose = tools.find(t => t.name === 'propose_ontology');
  const patchProps = propose.inputSchema.properties.patch.properties;
  assert.deepEqual(patchProps.sources.items.required, ['id', 'kind', 'ref', 'text']);
  assert.ok(patchProps.relations.items.required.includes('predicate'));
  assert.ok(patchProps.quantities.items.required.includes('subjectIds'));
  assert.ok(patchProps.conditions.items.required.includes('requiredForAcceptance'));

  await assert.rejects(
    call(store, 'propose_ontology', {
      reason: '故意缺多个字段测试聚合报错',
      content: {
        goal: '测试量测',
        sources: [{id: 's1', kind: 'human'}],
        objects: [{id: 'o1', name: '胶点', description: '胶点', state: 'known', sourceIds: ['s1']}],
        relations: [{id: 'r1', name: '包含', description: '包含关系', state: 'known', sourceIds: ['s1']}],
        quantities: [{id: 'q1', name: '半径', description: '半径', state: 'known', sourceIds: ['s1']}],
        conditions: [{id: 'c1', name: '倍率', description: '固定倍率', state: 'known', sourceIds: ['s1']}],
      },
    }),
    err => {
      const msg = String(err.message || err);
      for (const expected of [
        'sources[0].ref',
        'sources[0].text',
        'relations[0].subjectId',
        'relations[0].objectId',
        'relations[0].predicate',
        'quantities[0].subjectIds',
        'quantities[0].unit',
        'conditions[0].requiredForAcceptance',
      ]) {
        assert.ok(msg.includes(expected), `missing ${expected} in: ${msg}`);
      }
      return true;
    },
  );
});

test('ontology proposals and confirmations auto-persist on saved projects without opening dialogs on drafts', async t => {
  const prevWin = globalThis.window, prevTauri = globalThis.isTauri;
  t.after(() => { globalThis.window = prevWin; globalThis.isTauri = prevTauri; });
  const saves = [];
  globalThis.isTauri = true;
  globalThis.window = {__TAURI_INTERNALS__: {invoke: async (name, args) => {
    if (name === 'save_project_document') {
      saves.push({path: args.path, understanding: JSON.parse(args.content).understanding});
      return args.path || '/tmp/dialog.agentcv';
    }
  }}};

  // Unsaved draft project (projectPath = null) -> never triggers save dialog
  const draft = new SessionStore();
  const r0 = result(await call(draft, 'propose_ontology', {
    reason: '空白草稿不弹保存窗',
    patch: {
      goal: '草稿测试',
      sources: [{id: 's1', kind: 'human', ref: '对话', text: '测试'}],
    },
  }));
  assert.equal(r0.saved, false);
  assert.equal(saves.length, 0);

  // Saved project (projectPath set) -> both propose_ontology and confirmOntologyProposal auto-persist
  const savedStore = new SessionStore();
  savedStore.projectPath = '/tmp/padC.agentcv';
  const r1 = result(await call(savedStore, 'propose_ontology', {
    reason: '已保存项目自动持久化草案',
    patch: {
      goal: '自动保存测试',
      sources: [{id: 's1', kind: 'human', ref: '对话', text: '测试'}],
      objects: [{id: 'o1', name: 'Kovar 框', description: '金属框', state: 'known', sourceIds: ['s1']}],
    },
  }));
  assert.equal(r1.saved, true);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].path, '/tmp/padC.agentcv');
  assert.equal(saves[0].understanding.pending.id, r1.proposalId);

  savedStore.confirmOntologyProposal(r1.proposalId);
  await savedStore.pendingSave?.promise;
  assert.equal(saves.length, 2);
  assert.equal(saves[1].understanding.revision, 1);
  assert.equal(saves[1].understanding.pending, null);
  assert.equal(saves[1].understanding.current.content.objects[0].name, 'Kovar 框');
});
