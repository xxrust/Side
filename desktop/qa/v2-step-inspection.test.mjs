import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionStore} from '../src/v2/session-store.js';
import {captureWorkpieceArtifactPixels} from '../src/workpiece-live-state.js';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const imageArtifact = id => ({id, type: 'image', dataURL: png});
const contour = (id, label, points) => ({id, label, geometry: {points}});

test('L3 chooses live lid and pkg contours, then falls back to saved positioning boxes', () => {
  const store = new SessionStore();
  const edge = [[8, 9], [20, 25]];
  const model = Array.from({length: 20}, (_, i) => ({x: i, y: i % 3}));
  const contours = [
    contour('lid-model', '盖板模型（推估）', model),
    contour('lid-top', 'lid top measured', edge),
    contour('lid-top-support', '像素支持', [[8, 10]]),
    contour('pkg-top', 'pkg top estimated', edge),
    contour('pkg-left', 'pkg left measured', edge),
    contour('other-bottom', '边界', edge),
  ];
  store.liveWorkpieceResults.set('a', {
    runs: [{runId: 'live', schemeNodeId: 'geometry', structuredLayers: [{objects: contours}]}],
  });
  store.project.data.algorithmRuns = [
    {runId: 'historical', schemeNodeId: 'geometry', imageId: 'a', result: {bbox: [0, 0, 12, 8]}},
    {runId: 'saved', schemeNodeId: 'locate', sourceBinding: {images: [{imageId: 'a'}]}, result: {bbox: [10, 20, 80, 42]}},
  ];

  const {runId, overlay} = store.getAlgorithmOverlayForImage('a');
  assert.equal(runId, 'live');
  assert.equal(overlay.kind, 'structured');
  const [lidModel, lidEdge, support, pkgEstimate, pkgEdge, other] = overlay.items;
  assert.equal(lidModel.color, '#38bdf8');
  assert.equal(lidModel.closed, true);
  assert.equal(lidModel.lineWidth, 2);
  assert.equal(lidModel.badge, 'lid 盖板');
  assert.equal(lidModel.dashed, true);
  assert.equal(lidEdge.badge, null);
  assert.equal(lidEdge.dashed, false);
  assert.equal(support.isSupport, true);
  assert.equal(support.badge, null);
  assert.equal(pkgEstimate.color, '#34d399');
  assert.equal(pkgEstimate.dashed, true);
  assert.equal(pkgEstimate.badge, 'pkg');
  assert.equal(pkgEdge.badge, null);
  assert.equal(other.color, '#f59e0b');
  assert.deepEqual(store.getAlgorithmOverlayForImage('a', 'locate').overlay.shapes, [
    {type: 'rect', x: 10, y: 20, width: 80, height: 42, label: '工件定位框', color: '#34d399'},
  ]);
  assert.equal(store.getAlgorithmOverlayForImage('b'), null);
});

test('saved and live workpiece records resolve Chinese classification, regression and evidence', () => {
  const store = new SessionStore();
  store.project.data.purposeScheme = {
    classificationSpec: {categories: [
      {id: 'GOOD', title: '正常', quality: 'good'},
      {id: 'SKEW', label: '歪斜', quality: 'bad'},
    ]},
  };
  store.project.data.datasetExecutions = [{
    id: 'batch', processed: 2, total: 2,
    counts: {execution: {FAULT: 0}, regression: {matched: 1, mismatched: 1}},
    units: [
      {imageIds: ['a'], result: {categoryId: 'GOOD'}, regression: {status: 'MATCH', expected: ['GOOD']}},
      {imageIds: ['b'], categoryId: 'SKEW', regression: 'MISMATCH', expectedClassification: {categoryIds: ['GOOD']}},
    ],
  }, {
    id: 'single', inspectionScope: 'current', processed: 1, total: 1,
    units: [{imageIds: ['a'], categoryId: 'GOOD', regression: 'MATCH'}],
  }];

  assert.deepEqual(store.getDatasetSummary(), {
    processed: 2, total: 2, matched: 1, mismatched: 1, faults: 0, executionId: 'batch', hasExecution: true,
  });
  assert.equal(store.getImageVerdict('a').categoryTitle, '正常');
  assert.equal(store.getImageVerdict('a').regressionStatus, 'MATCH');
  assert.equal(store.getImageVerdict('b').categoryTitle, '歪斜');
  assert.equal(store.getImageVerdict('b').regressionStatus, 'MISMATCH');
  assert.deepEqual(store.getImageVerdict('b').expected, {categoryIds: ['GOOD']});
  assert.equal(store.getImageVerdict('c'), null);

  store.liveWorkpieceResults.set('a', {record: {
    result: {categoryId: 'SKEW', quality: 'bad', reasons: ['盖板越界']},
    execution: {status: 'COMPLETED'},
    regression: {status: 'MISMATCH', expected: ['GOOD']},
    nodeStates: [{nodeId: 'geometry', status: 'VALID'}],
  }});
  assert.deepEqual(store.getImageVerdict('a'), {
    categoryId: 'SKEW', categoryTitle: '歪斜', quality: 'bad', regressionStatus: 'MISMATCH',
    expected: ['GOOD'], reasons: ['盖板越界'], nodeStates: [{nodeId: 'geometry', status: 'VALID'}],
    executionStatus: 'COMPLETED',
  });
});

test('step view prefers overlay, weld band and positioning renders in that order', () => {
  const store = new SessionStore();
  const run = {
    runId: 'band-1', schemeNodeId: 'band', status: 'SUCCEEDED', imageId: 'a',
    workpieceUnit: {id: 'unit-a', imageIds: ['a']},
    durationMs: 19.3, result: {brightFrac: 0.106, bandMean: 56.08, status: 'UNVERIFIED'},
    artifacts: [imageArtifact('shared_overlay'), imageArtifact('unweld_overlay'), imageArtifact('overlay'),
      {id: 'search_view', label: '搜索视图', type: 'image', path: '/tmp/search.png'}],
  };
  store.project.data.algorithmRuns = [run];
  captureWorkpieceArtifactPixels(store.project, 'unit-a', [run]);
  let view = store.getStepViewForImage('a', 'band');
  assert.equal(view.preferredArtifact.id, 'overlay');
  assert.equal(view.preferredArtifact.dataURL, png);
  assert.deepEqual(view.metadataOnlyArtifactNames, ['搜索视图']);
  assert.match(view.summary, /焊缝亮带 10\.6% · 均值 56\.1 · 待验证 · 19\.3 ms/);

  run.artifacts = run.artifacts.filter(item => item.id !== 'overlay');
  assert.equal(store.getStepViewForImage('a', 'band').preferredArtifact.id, 'unweld_overlay');
  run.artifacts = run.artifacts.filter(item => item.id !== 'unweld_overlay');
  assert.equal(store.getStepViewForImage('a', 'band').preferredArtifact.id, 'shared_overlay');
  assert.equal(store.getStepViewForImage('b', 'band'), null);

  const locate = {runId: 'live-locate', schemeNodeId: 'locate', status: 'SUCCEEDED', result: {
    bbox: [7, 9, 200, 80], boundaryChecks: [{status: 'PASS'}],
  }, artifacts: [{id: 'overlay', type: 'image'}]};
  store.liveWorkpieceResults.set('a', {
    runs: [locate], artifactsByRun: new Map([[locate.runId, [imageArtifact('overlay')]]]),
  });
  view = store.getStepViewForImage('a', 'locate');
  assert.equal(view.preferredArtifact.id, 'overlay');
  assert.equal(view.summary, '定位框 200×80 px · 边界 PASS');
});

test('image navigation preserves the chosen step and resets its artifact override', async () => {
  const store = new SessionStore();
  store.project.data.images = [{id: 'a'}, {id: 'b'}];
  store.project.data.activeId = 'a';
  store.setActiveStep('band', 'details');
  store.toggleStepCompare(true);
  store.selectImage('b');
  assert.equal(store.activeStepNodeId, 'band');
  assert.equal(store.activeStepArtifactId, null);
  assert.equal(store.stepCompareOriginal, true);
  store.setActiveStep(null);
  assert.equal(store.stepCompareOriginal, false);
  await store.newProject();
  assert.equal(store.activeStepNodeId, null);
  assert.equal(store.liveWorkpieceResults.size, 0);
});

test('browser preview declines real execution without creating a run', async () => {
  const store = new SessionStore();
  const result = await store.runInspection('current');
  assert.equal(result.ok, false);
  assert.match(result.text, /浏览器预览模式无法执行 Python\/Rust 实算/);
  assert.equal(store.busy, false);
  assert.equal(store.liveWorkpieceResults.size, 0);
});
