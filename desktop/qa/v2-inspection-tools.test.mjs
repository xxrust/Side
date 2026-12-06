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
