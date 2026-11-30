import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionStore} from '../src/v2/session-store.js';
import {VisionStage} from '../src/v2/vision-stage.js';
import {captureWorkpieceArtifactPixels} from '../src/workpiece-live-state.js';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const imageArtifact = id => ({id, type: 'image', dataURL: png});
const contour = (id, label, points) => ({id, label, geometry: {points}});

function overlayStore() {
  const store = new SessionStore();
  store.project.data.images = [{id: 'a', name: 'a.bmp', width: 1024, height: 1024}];
  store.project.data.activeId = 'a';
  store.setActiveStep('02a', 'overlay');
  return store;
}

function annotate(store, shapes) {
  return store._handleMcpRequest({
    method: 'tools/call',
    params: {name: 'annotate_overlay', arguments: {turn_id: 't1', shapes}},
  });
}

test('annotate_overlay normalizes mixed coordinate formats and reveals L2 on the active step', async () => {
  const store = overlayStore();
  store.layerVisibility.L2 = false;
  const a = {x: 5, y: 9}, b = {x: 15, y: 19}, c = {x: 10, y: 23};
  const response = await annotate(store, [
    {kind: 'polyline', points: [[5, 9], b, [10, 23]]},
    {kind: 'line', points: [a, [15, 19]]},
    {kind: 'line', x1: 5, y1: 9, x2: 15, y2: 19},
    {kind: 'line', vertices: [a, b, c]},
    {kind: 'rect', x: 15, y: 19, width: -10, height: -10},
    {kind: 'rect', bbox: [5, 9, 10, 10]},
    {kind: 'rect', min: [15, 19], max: a},
    {kind: 'rect', x1: 15, y1: 19, x2: 5, y2: 9},
    {kind: 'measure', start: [5, 9], end: b},
    {geometry: {kind: 'measure', from: a, to: [15, 19]}},
    {kind: 'polygon', points: [a, b, [10, 23]]},
    {kind: 'point', point: [5, 9]},
  ]);
  assert.equal(JSON.parse(response.content[0].text).disposition, 'APPLY');
  assert.equal(store.layerVisibility.L2, true);
  assert.equal(store.activeStepArtifactId, 'overlay');
  const {turn} = store.getVisibleAgentTurns('a')[0];
  const rect = {kind: 'rect', min: a, max: b};
  assert.deepEqual(turn.shapes.map(shape => shape.geometry), [
    {kind: 'polyline', vertices: [a, b, c]},
    {kind: 'line', ends: [a, b]},
    {kind: 'line', ends: [a, b]},
    {kind: 'polyline', vertices: [a, b, c]},
    rect, rect, rect, rect,
    {kind: 'measure', ends: [a, b]},
    {kind: 'measure', ends: [a, b]},
    {kind: 'polygon', vertices: [a, b, c]},
    {kind: 'point', p: a},
  ]);
  await assert.rejects(annotate(store, [{kind: 'polyline', vertices: [a, a]}]), /INVALID_GEOMETRY/);
  assert.equal(store.getVisibleAgentTurns('a')[0].turn, turn);
});

test('overlay and ROI jumps focus a line without reselecting the image or leaving the step', async () => {
  const store = overlayStore();
  await annotate(store, [{kind: 'line', ends: [[100, 689], [150, 689]]}]);
  store.layerVisibility.L2 = false;
  store.selectImage = () => assert.fail('already viewing the target image');
  let presented;
  store.addEventListener('presentation-applied', event => { presented = event.detail; });

  const targetBounds = {minX: 100, minY: 689, maxX: 150, maxY: 690, width: 50, height: 1, cx: 125, cy: 689.5};
  assert.equal(store.handleTerminalLinkJump('[overlay:t1]').ok, true);
  assert.deepEqual(presented, {turnId: 't1', decision: {camera: 'FIT_TARGET', targetBounds}});
  assert.equal(store.activeStepNodeId, '02a');
  assert.equal(store.activeStepArtifactId, 'overlay');
  assert.equal(store.layerVisibility.L2, true);

  assert.equal(store.handleTerminalLinkJump('[roi:a.bmp#a1]').ok, true);
  assert.equal(presented.decision.camera, 'FIT_TARGET');
  assert.deepEqual(presented.decision.targetBounds, targetBounds);
});

test('registered step overlay and loupe paint a cased polyline, and the line wins over its enclosing ROI', async () => {
  const store = overlayStore();
  store.addHumanMark('a', {kind: 'rect', min: {x: 85, y: 675}, max: {x: 145, y: 720}});
  await annotate(store, [{kind: 'polyline', points: [[100, 689], [120, 689], [130, 700]]}]);
  const primaryFrame = {bitmap: {width: 1024, height: 1024}, width: 1024, height: 1024};
  const stepFrame = {...primaryFrame, bitmap: {...primaryFrame.bitmap}};
  const events = new Map();
  const noop = () => {};
  const calls = [];
  const ctx = {
    save: noop, restore: noop, beginPath: noop, rect: noop, clip: noop,
    setLineDash: noop, moveTo: (...args) => calls.push(['move', ...args]), lineTo: noop,
    arc: noop, fill: noop, fillRect: noop, fillText: noop, strokeRect: noop,
    measureText: () => ({width: 12}),
    stroke() { calls.push(['stroke', this.strokeStyle, this.lineWidth]); },
    drawImage: (...args) => calls.push(['image', ...args]),
  };
  const stage = Object.assign(Object.create(VisionStage.prototype), {
    store, primaryFrame, stepFrame, camera: {scale: 1, x: 0, y: 0}, tool: 'select',
    root: {focus: noop},
    canvas: {
      clientWidth: 800, clientHeight: 720,
      getBoundingClientRect: () => ({left: 0, top: 0, width: 800}),
      addEventListener: (name, callback) => events.set(name, callback),
    },
    canvasWrap: {addEventListener: noop},
    _syncTelemetryButtons: noop, _renderHud: noop, paint: noop,
  });
  stage._paintSingleSurface(ctx, stepFrame.bitmap, stage.camera, 0, 'a', true, true);
  assert.equal(calls[0][1], stepFrame.bitmap);
  assert.deepEqual(calls.slice(1, 4), [
    ['move', 100, 689], ['stroke', 'rgba(9, 11, 14, 0.90)', 4], ['stroke', '#f472b6', 2],
  ]);

  stage._bindEvents();
  events.get('pointerdown')({button: 0, clientX: 115, clientY: 689});
  assert.equal(stage.selectedAgentShape.shape.id, 'a1');
  events.get('pointerdown')({button: 0, clientX: 100, clientY: 705});
  assert.equal(stage.selectedAgentShape, null);
  assert.equal(stage.selectedMarkId, store.getHumanMarks('a')[0].id);

  calls.length = 0;
  stage._paintPipLoupe(ctx, 800, 720, {
    corner: 'TL', magnification: 4, targetBounds: {cx: 115, cy: 694},
  });
  assert.deepEqual(calls[0], ['image', stepFrame.bitmap, 95, 674, 40, 40, 14, 14, 160, 160]);
  assert.deepEqual(calls[1], ['move', 34, 74]);
  assert.deepEqual(calls[3], ['stroke', '#f472b6', 2]);
});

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

test('run-completed CustomEvent never poisons camera with NaN in VisionStage', async () => {
  const store = new SessionStore();
  let paints = 0;
  const stage = Object.assign(Object.create(VisionStage.prototype), {
    store,
    mediaRevision: 0,
    camera: {scale: 0.7, x: 40, y: 20, fitted: true},
    primaryFrame: {width: 1280, height: 1024, bitmap: {}},
    canvas: {clientWidth: 960, clientHeight: 800},
    _syncMedia: async () => {},
    _renderStepBar() {},
    _renderFilmstrip() {},
    _syncTelemetryButtons() {},
    _renderHud() {},
    _publishViewportMetrics() {},
    paint() { paints++; },
  });
  stage._bindStore();
  store.emitChange('run-completed', {scope: 'current'});
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(Number.isFinite(stage.camera.scale), true);
  assert.equal(Number.isFinite(stage.camera.x), true);
  assert.equal(Number.isFinite(stage.camera.y), true);
  assert.equal(stage.camera.scale, 0.7);
  assert.ok(paints >= 2);
  // Direct malformed bounds must also leave camera intact
  stage.focusSourceBounds(new CustomEvent('run-completed'));
  assert.equal(stage.camera.scale, 0.7);
});
