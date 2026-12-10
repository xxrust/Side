import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {ProjectionHost} from '../src/v2/projections.js';
import {SessionStore, V2_MCP_TOOLS} from '../src/v2/session-store.js';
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
    {kind: 'circle', center: a, r: 4.5},
    {kind: 'circle', cx: 5, cy: 9, radius: 4.5},
    {geometry: {kind: 'circle', x: 5, y: 9, radius: 4.5}},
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
    {kind: 'circle', center: a, r: 4.5},
    {kind: 'circle', center: a, r: 4.5},
    {kind: 'circle', center: a, r: 4.5},
  ]);
  const schema = V2_MCP_TOOLS.find(tool => tool.name === 'annotate_overlay').inputSchema.properties.shapes.items.properties;
  assert.ok(schema.kind.enum.includes('circle'));
  assert.ok(schema.center.anyOf.some(form => form.type === 'object'));
  assert.equal(schema.r.type, 'number');
  assert.equal(schema.radius.type, 'number');
  await assert.rejects(annotate(store, [{kind: 'polyline', vertices: [a, a]}]), /INVALID_GEOMETRY/);
  await assert.rejects(annotate(store, [{kind: 'circle', center: a, r: -1}]), /INVALID_GEOMETRY/);
  assert.equal(store.getVisibleAgentTurns('a')[0].turn, turn);
});

function drawingStage() {
  const store = overlayStore();
  const events = new Map();
  const noop = () => {};
  const stage = Object.assign(Object.create(VisionStage.prototype), {
    store, primaryFrame: {width: 1024, height: 1024}, camera: {scale: 2, x: 20, y: 10}, tool: 'select',
    _openMarkEditor: (geometry, _mark, confirm) => confirm(geometry, ''),
    root: {focus: noop},
    canvas: {
      style: {}, clientWidth: 950, clientHeight: 720,
      getBoundingClientRect: () => ({left: 11, top: 33, width: 950}),
      addEventListener: (name, callback) => events.set(name, callback),
    },
    canvasWrap: {addEventListener: noop},
    _syncTelemetryButtons: noop, _renderHud: noop, _updateCursorProbe: noop, _publishViewportMetrics: noop, paint: noop,
    onRequestFocusTerminal: () => assert.fail('an active path should retain keyboard focus'),
  });
  stage._bindEvents();
  const key = (value, shiftKey = false) => stage.handleStageKeydown({key: value, shiftKey, preventDefault: noop});
  const pointer = (type, x, y, shiftKey = false) => {
    const screen = stage.sourceToScreen(x, y);
    events.get(type)({button: 0, pointerId: 1, clientX: screen.x + 11, clientY: screen.y + 33, shiftKey});
  };
  const click = (x, y, shiftKey) => {
    pointer('pointerdown', x, y, shiftKey);
    pointer('pointerup', x, y, shiftKey);
  };
  return {store, stage, key, pointer, click, events};
}

test('point clicks select a mark, support Shift batching, and quote immediately', () => {
  const {store, stage, key, click} = drawingStage();
  key('k');
  click(-5, 10);
  assert.equal(store.getHumanMarks('a').length, 0);
  click(5.5, 9, true);
  assert.equal(stage.tool, 'point');
  click(30, 30);
  const [first, second] = store.getHumanMarks('a');
  assert.deepEqual(first.geometry, {kind: 'point', p: {x: 5.5, y: 9}});
  assert.deepEqual(second.geometry, {kind: 'point', p: {x: 30, y: 30}});
  assert.equal(stage.selectedMarkId, second.id);
  assert.equal(stage.tool, 'select');
  let token;
  stage.onQuoteToken = value => { token = value; };
  key('q');
  assert.match(token, /#2$/);
});

test('polyline editing commits three open vertices and deduplicates the last double-click', () => {
  const {store, stage, key, click, pointer} = drawingStage();
  key('k');
  click(5, 5);
  key('e');
  click(20, 40);
  click(50, 40);
  click(60, 70);
  key('Backspace');
  assert.equal(stage.draft.vertices.length, 2);
  assert.equal(store.getHumanMarks('a').length, 1);
  click(50, 70);
  key('Enter');
  assert.deepEqual(store.getHumanMarks('a')[1].geometry, {
    kind: 'polyline', vertices: [{x: 20, y: 40}, {x: 50, y: 40}, {x: 50, y: 70}],
  });
  assert.equal(stage.tool, 'select');
  assert.equal(store.activity.geometryDraft, false);

  key('e');
  click(100, 100);
  key('Enter');
  assert.equal(stage.draft.vertices.length, 1);
  key('Delete');
  assert.equal(stage.draft, null);
  click(100, 100);
  click(110, 115);
  click(111, 116);
  pointer('dblclick', 111, 116, true);
  assert.deepEqual(store.getHumanMarks('a')[2].geometry, {
    kind: 'polyline', vertices: [{x: 100, y: 100}, {x: 110, y: 115}],
  });
  assert.equal(stage.tool, 'polyline');
  click(130, 130);
  key('Escape');
  assert.equal(stage.draft, null);
  assert.equal(store.getHumanMarks('a').length, 3);
});

test('three perimeter clicks define a circle in source coordinates and allow correcting a collinear point', () => {
  const {store, stage, key, pointer, click} = drawingStage();
  key('c');
  click(70, 60);
  click(70, 60);
  assert.equal(stage.draft.vertices.length, 1);
  click(90, 60);
  click(100, 60);
  key('Enter');
  assert.equal(store.getHumanMarks('a').length, 0);
  assert.equal(stage.draft.vertices.length, 2);
  click(80, 70, true);
  assert.equal(stage.tool, 'circle');
  assert.deepEqual(store.getHumanMarks('a')[0].geometry, {kind: 'circle', center: {x: 80, y: 60}, r: 10});
  key('l');
  pointer('pointerdown', 200, 100);
  pointer('pointerup', 202, 100);
  assert.deepEqual(store.getHumanMarks('a')[1].geometry, {kind: 'line', ends: [{x: 200, y: 100}, {x: 202, y: 100}]});
  assert.equal(stage.tool, 'select');
});

test('three-point circle preserves source vertices across zoom, pan, backspace undo, and collinear retry', () => {
  const {store, stage, key, pointer, click, events} = drawingStage();
  const toasts = [];
  store.addEventListener('toast', e => toasts.push(e.detail));
  key('c');
  click(100, 120);
  // Zoom in with wheel between clicks 1 and 2
  const beforeScale = stage.camera.scale;
  events.get('wheel')({clientX: 250, clientY: 250, deltaY: -120, preventDefault: () => {}});
  assert.ok(stage.camera.scale > beforeScale);
  assert.equal(stage.draft.vertices.length, 1);
  // Space-pan between clicks 1 and 2
  stage.spaceDown = true;
  events.get('pointerdown')({button: 0, pointerId: 2, clientX: 200, clientY: 200});
  events.get('pointermove')({button: 0, pointerId: 2, clientX: 240, clientY: 180});
  events.get('pointerup')({button: 0, pointerId: 2, clientX: 240, clientY: 180});
  stage.spaceDown = false;
  assert.equal(stage.draft.vertices.length, 1);
  // Click second point, undo it with Backspace, then place it again
  click(140, 120);
  assert.equal(stage.draft.vertices.length, 2);
  key('Backspace');
  assert.equal(stage.draft.vertices.length, 1);
  click(140, 120);
  // Collinear third click triggers toast and keeps draft open
  click(180, 120);
  assert.equal(store.getHumanMarks('a').length, 0);
  assert.equal(stage.draft.vertices.length, 2);
  assert.match(toasts.at(-1)?.text || '', /远离前两点连线/);
  // Valid third point commits exact circle in source coordinates
  click(120, 140);
  assert.equal(stage.draft, null);
  assert.equal(stage.tool, 'select');
  const geom = store.getHumanMarks('a')[0].geometry;
  assert.equal(geom.kind, 'circle');
  assert.ok(Math.abs(geom.center.x - 120) < 1e-6);
  assert.ok(Math.abs(geom.center.y - 120) < 1e-6);
  assert.ok(Math.abs(geom.r - 20) < 1e-6);
});

test('canvas drafts paint open path vertices, a dashed radius and source-pixel measurements', () => {
  const {stage, key, pointer, click} = drawingStage();
  const noop = () => {};
  const calls = [];
  const ctx = {
    save: noop, restore: noop, drawImage: noop, beginPath: noop, moveTo: noop, stroke: noop,
    rect: noop, fillRect: noop, measureText: () => ({width: 60}),
    closePath: () => calls.push(['close']),
    fill: () => calls.push(['fill']),
    lineTo: (x, y) => calls.push(['line', x, y]),
    arc: (x, y, r) => calls.push(['arc', x, y, r]),
    setLineDash: dash => calls.push(['dash', ...dash]),
    fillText: badge => calls.push(['badge', badge]),
  };
  const paint = () => stage._paintSingleSurface(ctx, stage.primaryFrame, stage.camera, 0, 'a', true, true);

  key('e');
  click(10, 10);
  click(20, 10);
  pointer('pointermove', 20, 15);
  paint();
  assert.deepEqual(calls.filter(([type]) => type === 'line'), [['line', 60, 30], ['line', 60, 40]]);
  assert.deepEqual(calls.filter(([type]) => type === 'arc'), [['arc', 40, 30, 2], ['arc', 60, 30, 2]]);
  assert.equal(calls.some(([type]) => type === 'close'), false);
  assert.deepEqual(calls.at(-1), ['badge', '15.0 px']);

  calls.length = 0;
  key('c');
  click(70, 60);
  click(90, 60);
  pointer('pointermove', 80, 70);
  paint();
  assert.deepEqual(calls[0], ['arc', 180, 130, 20]);
  assert.ok(calls.some(([kind, text]) => kind === 'badge' && text === 'R 10.0 px'));
  key('Backspace');
  assert.equal(stage.draft.vertices.length, 1);
  key('Escape');
  assert.equal(stage.draft, null);

  calls.length = 0;
  key('l');
  pointer('pointerdown', 60, 60);
  pointer('pointermove', 70, 50);
  paint();
  assert.deepEqual(calls.at(-1), ['badge', '14.1 px · -45.0°']);
  pointer('pointerup', 70, 50);
  paint();
  assert.deepEqual(calls.findLast(([kind]) => kind === 'badge'), ['badge', '#1']);
});

test('clicking a painted badge renames the mark while dragging the badge moves it', () => {
  const {store, stage, click, pointer} = drawingStage();
  const original = store.addHumanMark('a', {kind:'point', p:{x:40,y:50}});
  const noop = () => {};
  const ctx = {save:noop, restore:noop, drawImage:noop, beginPath:noop, moveTo:noop, lineTo:noop,
    stroke:noop, arc:noop, fill:noop, fillRect:noop, fillText:noop, setLineDash:noop,
    measureText:() => ({width:48})};
  stage.paint = () => stage._paintSingleSurface(ctx, stage.primaryFrame, stage.camera, 0, 'a', true, true);
  let edits = 0;
  stage._openMarkEditor = (geometry, mark, confirm, aliasOnly) => {
    assert.equal(aliasOnly, true);
    assert.equal(mark.id, original.id);
    confirm(geometry, ++edits === 1 ? '胶点A' : '胶点B');
  };
  stage.paint();
  const {x,y} = stage.screenToSource(stage.markBadges[0].x+25, stage.markBadges[0].y+6);
  click(x,y);
  click(x,y);
  assert.equal(store.getHumanMarks('a')[0].label, '胶点B');
  assert.equal(store.getHumanMarks('a')[0].number, original.number);
  assert.deepEqual(store.getHumanMarks('a')[0].geometry, original.geometry);
  pointer('pointerdown',x,y);
  pointer('pointerup',x+10,y+5);
  assert.deepEqual(store.getHumanMarks('a')[0].geometry.p,{x:50,y:55});
  assert.equal(edits,2);
  store.layerVisibility.L1 = false;
  stage.paint();
  assert.equal(stage.markBadges.length,0);
});

test('human and Agent hit testing uses the actual shapes at the current zoom', async () => {
  const {store, stage} = drawingStage();
  const cases = [
    [{kind: 'point', p: {x: 40, y: 40}}, {x: 45, y: 40}, {x: 44, y: 44}],
    [{kind: 'circle', center: {x: 100, y: 100}, r: 20}, {x: 124, y: 100}, {x: 120, y: 120}],
    [{kind: 'polyline', vertices: [{x: 200, y: 200}, {x: 240, y: 200}, {x: 240, y: 240}]}, {x: 236, y: 220}, {x: 220, y: 220}],
    [{kind: 'line', ends: [{x: 300, y: 300}, {x: 340, y: 340}]}, {x: 320, y: 323}, {x: 300, y: 340}],
    [{kind: 'rect', min: {x: 350, y: 300}, max: {x: 370, y: 340}}, {x: 360, y: 320}, {x: 375, y: 320}],
    [{kind: 'polygon', vertices: [{x: 400, y: 300}, {x: 440, y: 300}, {x: 400, y: 340}]}, {x: 420, y: 303}, {x: 440, y: 340}],
  ];
  await annotate(store, cases.map(([geometry]) => geometry));
  for (const [geometry, hit, miss] of cases) {
    const mark = store.addHumanMark('a', geometry);
    assert.equal(stage._hitTestHumanMark('a', hit), mark);
    assert.equal(stage._hitTestHumanMark('a', miss), null);
    assert.deepEqual(stage._hitTestAgentShape('a', hit)?.shape.geometry, geometry);
    assert.equal(stage._hitTestAgentShape('a', miss), null);
  }
});

test('select drags move a mark with a new revision and undo restores its original quote', () => {
  const {store, key, pointer, click} = drawingStage();
  key('k');
  click(25, 35);
  const before = store.getHumanMarks('a')[0];
  pointer('pointerdown', 25, 35);
  pointer('pointermove', 40, 45);
  assert.equal(store.getHumanMarks('a')[0], before);
  pointer('pointerup', 40, 45);
  const after = store.getHumanMarks('a')[0];
  assert.deepEqual(after.geometry.p, {x: 40, y: 45});
  assert.equal(after.number, before.number);
  assert.notEqual(after.uri, before.uri);
  assert.ok(store.undo());
  assert.equal(store.getHumanMarks('a')[0], before);
  assert.ok(store.redo());
  assert.equal(store.getHumanMarks('a')[0], after);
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
    save: noop, restore: noop, beginPath: noop, closePath: noop, rect: noop, clip: noop,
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

class ProjectionElement extends EventTarget {
  constructor(tagName, text = '') {
    super();
    this.tagName = tagName.toUpperCase();
    this.text = text;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.scrollTop = 0;
    this.classList = {add() {}, toggle() {}};
  }

  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.text = value; this.replaceChildren(); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) {
    for (const node of nodes) {
      if (node.tagName === '#FRAGMENT') {
        this.append(...node.children);
      } else {
        this.children.push(node);
        node.parent = this;
      }
    }
  }

  after(node) {
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this) + 1, 0, node);
    node.parent = this.parent;
  }

  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  focus() {}
  scrollIntoView() {}
}

function projectionDocument() {
  const doc = new EventTarget();
  doc.createElement = tag => Object.assign(new ProjectionElement(tag), {ownerDocument: doc});
  doc.createElementNS = (_, tag) => doc.createElement(tag);
  doc.createTextNode = text => new ProjectionElement('#text', text);
  doc.createDocumentFragment = () => new ProjectionElement('#fragment');
  return doc;
}

function setTestGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {configurable: true, value});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

function graphFixture(t, doc = projectionDocument()) {
  setTestGlobal(t, 'document', doc);
  const store = new SessionStore();
  store.project.data.images = [{id: 'a', name: 'a.bmp'}, {id: 'b', name: 'b.bmp'}];
  store.project.data.activeId = 'a';
  store.project.data.purposeScheme = {operatorGraph: {nodes: [
    {id: 'locate', title: '工件定位', expectedOutputs: ['bbox']},
    {id: 'band', title: '焊缝检测', inputs: {region: {nodeId: 'locate', artifactId: 'bbox'}},
      expectedOutputs: ['overlay'], code: 'score = 1\nresult = score',
      documentation: '定位。\n\n取样。\n\n计算。\n\n判定。',
      justification: {boundaries: [{condition: '环带完整'}]}, parameters: {limits: {score: 0.7}}},
  ], edges: [{from: 'locate', to: 'band'}]}};
  store.project.data.algorithmRuns = [
    {runId: 'a-band', imageId: 'a', schemeNodeId: 'band', status: 'SUCCEEDED', durationMs: 19.3,
      result: {brightFrac: 0.125, boundaryChecks: [{id: 'coverage', status: 'PASS'}, {id: 'contrast', status: 'FAIL', actual: 0, threshold: 8}]}},
  ];
  const explain = t.mock.fn();
  const quote = t.mock.fn();
  const host = new ProjectionHost({store, onExplainNode: explain, onQuoteToken: quote});
  const key = (key, options) => host.handleKeydown({key, preventDefault() {}, ...options});
  const openGraph = (id = 'band') => store.setProjection('graph', id);
  openGraph();
  return {store, host, key, openGraph, explain, quote, doc};
}

function projectionElements(parent, className) {
  return parent.children.flatMap(child => [
    ...((child.className || child.attributes.get('class') || '').split(' ').includes(className) ? [child] : []),
    ...projectionElements(child, className),
  ]);
}

test('flowchart detail is a single summary row and v opens the selected operator step directly', t => {
  const {store, host, key} = graphFixture(t);
  assert.equal(host.detail.hidden, false);
  assert.equal(host.detail.children.length, 3);
  assert.match(host.detail.children[0].textContent, /band.*procedure.*DECLARED.*19\.3 ms/);
  assert.match(host.detail.children[1].textContent, /^IN.*band\.region ← locate\.bbox/);
  assert.match(host.detail.children[2].textContent, /^OUT.*overlay/);
  assert.doesNotMatch(host.root.textContent, /L[123] |limits\.score|score = 1/);
  assert.equal(projectionElements(host.body, 'v2-flow-svg').length, 1);
  assert.match(host.footer.textContent, /Enter 模块信息v 步骤渲染图/);
  assert.equal(key('c'), false);
  assert.equal(key('e'), false);
  assert.equal(key('v'), true);
  assert.equal(store.projection, 'stage');
  assert.equal(store.activeStepNodeId, 'band');
  assert.equal(host.graphInspectorNodeId, null);
});

test('Module Info shows the active image results, toggles numbered source, and routes Agent and step actions', t => {
  const {store, host, key, explain} = graphFixture(t);
  const read = t.mock.method(store, 'getStepViewForImage');
  assert.equal(key('Enter'), true);
  const [l1, l2, l3] = projectionElements(host.body, 'v2-node-layer');
  const tabs = projectionElements(host.body, 'v2-node-tabs')[0].children;
  const visible = () => [l1, l2, l3].map(panel => !panel.hidden);
  assert.deepEqual(visible(), [false, true, false]);
  assert.equal(tabs[1].attributes.get('aria-selected'), 'true');
  assert.match(l2.textContent, /L2 本图实测对照 · a\.bmp.*contrast: FAIL.*实测 0.*条件 8.*coverage: PASS.*12\.5%/);
  assert.equal(l1.children.length, 0);
  assert.equal(l3.children.length, 0);
  key('ArrowLeft');
  key('ArrowLeft');
  assert.deepEqual(visible(), [true, true, false]); // Parameters retain the same-run visual evidence.
  assert.match(l1.textContent, /环带完整.*struct limits.*score.*节点设计文档与交互图解/);
  key('ArrowRight');
  key('ArrowRight');
  key('ArrowRight');
  assert.deepEqual(visible(), [false, false, true]);
  assert.match(l3.textContent, /复制代码.*1score = 1\n2result = score/);
  assert.equal(host.graphInspectorNodeId, 'band');
  assert.equal(read.mock.callCount(), 1);
  store.emitChange('run-completed');
  assert.equal(host.graphInspectorPage, 2);
  projectionElements(host.body, 'v2-node-tabs')[0].children[1].onclick();
  assert.equal(host.graphInspectorPage, 1);
  assert.equal(key('e'), true);
  assert.equal(explain.mock.callCount(), 1);
  assert.match(explain.mock.calls[0].arguments[0].prompt, /\[node:band\].*\[img:a\.bmp\]/);

  assert.equal(host.graphInspectorNodeId, 'band');
  store.selectImage('b');
  assert.match(host.body.textContent, /L2 本图实测对照 · b\.bmp.*本图暂无此模块的实算结果/);
  assert.doesNotMatch(host.body.textContent, /coverage: PASS|19\.3 ms/);
  store.liveWorkpieceResults.set('b', {runs: [{runId: 'b-band', schemeNodeId: 'band',
    status: 'SUCCEEDED', durationMs: 8.4, result: {brightFrac: 0.25}}]});
  store.emitChange('run-completed');
  assert.match(host.body.textContent, /8\.4 ms.*L2 本图实测对照 · b\.bmp.*25\.0%/s);
  key('v');
  assert.equal(store.projection, 'stage');
  assert.equal(store.activeStepNodeId, 'band');
  assert.equal(host.graphInspectorNodeId, null);
});

test('measurements show saved step pixels, candidate scores and only recorded rejection reasons', async t => {
  const {store, host, key} = graphFixture(t);
  const run = store.project.data.algorithmRuns[0];
  const decoded = [];
  setTestGlobal(t, 'Image', class {
    naturalWidth = 20;
    naturalHeight = 10;
    async decode() { decoded.push(this.src); }
  });
  run.artifacts = [imageArtifact('overlay')];
  run.result = {selectedLine: {coordinateSpace: 'original-pixels', geometry: {from: {x: 1, y: 2}, to: {x: 4, y: 5}}},
    selectedCandidateId: 'edge-a', candidateSummary: [
    {id: 'edge-a', score: 12}, {id: 'edge-b', score: 0, rejectionReason: 'support too short'},
  ]};
  key('Enter');
  assert.match(host.body.textContent, /候选 edge-b得分 0 · support too short/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(decoded, [run.artifacts[0].dataURL]);
  assert.equal(projectionElements(host.body, 'v2-image-surface').length, 1);
  delete run.result.candidateSummary;
  store.emitChange('run-completed');
  assert.match(host.body.textContent, /本次记录未提供候选淘汰原因/);
});

test('summary-only rasters offer an explicit diagnostic run and never display the original as the result', async t => {
  const {store, host, key, window} = graphDomFixture(t);
  const run = store.project.data.algorithmRuns[0];
  const raster = {id: 'overlay', label: '量测渲染', type: 'image', pixelRetention: 'metadata-only'};
  run.artifacts = [raster];
  run.result.selectedLine = {coordinateSpace: 'original-pixels', geometry: {from: {x: 1, y: 2}, to: {x: 4, y: 5}}};
  const original = t.mock.method(store, 'loadImageBitmap');
  const next = {...run, runId: 'new-render'};
  const rerun = t.mock.method(store, 'runInspection', async () => {
    store.liveWorkpieceResults.set('a', {runs: [next], artifactsByRun: new Map([[next.runId, [{...raster, dataURL: png}]]])});
    store.emitChange('run-completed');
    return {ok: true};
  });
  setTestGlobal(t, 'Image', class {naturalWidth = 1; naturalHeight = 1; async decode() {}});
  key('Enter');
  const l2 = () => host.body.querySelector('#node-panel-1');
  assert.equal(l2().querySelector('canvas'), null);
  assert.equal(rerun.mock.callCount(), 0);
  const generate = [...l2().querySelectorAll('button')].find(b => b.textContent.includes('重跑本图'));
  generate.dispatchEvent(new window.MouseEvent('click'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(rerun.mock.calls[0].arguments, ['current', {imageId: 'a', diagnostics: true, preserveView: true}]);
  assert.equal(l2().querySelector('.v2-image-controls [aria-pressed=true]').textContent, '步骤图');
  assert.equal(l2().querySelector('figcaption').textContent, '量测渲染');
  assert.equal(original.mock.callCount(), 0);
  assert.equal(store.runArtifactURL('a', run, raster), null);
});

test('L2 plots recorded endpoints over the matching original image without recomputing on tab changes', async t => {
  const {store, host, key, window} = graphDomFixture(t);
  let draw;
  window.requestAnimationFrame = fn => { draw = fn; return 1; };
  window.cancelAnimationFrame = () => {};
  const geometry = {from: {x: 1, y: 2}, to: {x: 7, y: 4}};
  store.project.data.algorithmRuns[0].result = {measurementOutputs: ['a', 'b'].map(imageId => ({
    imageId, coordinateSpace: 'original-pixels', selection: {reason: `来自 ${imageId}`},
    lines: {top: {geometry}},
  }))};
  const bitmap = {};
  const load = t.mock.method(store, 'loadImageBitmap', async () => ({width: 20, height: 10, bitmap}));
  const ctx = {clearRect() {}, setTransform() {}, translate() {}, scale() {}, beginPath() {}, stroke() {},
    drawImage: t.mock.fn(), moveTo: t.mock.fn(), lineTo: t.mock.fn(), getImageData: () => ({data: [12, 34, 56, 255]})};
  window.HTMLCanvasElement.prototype.getContext = () => ctx;
  key('Enter');
  await new Promise(resolve => setImmediate(resolve));
  const surface = host.body.querySelector('.v2-image-surface');
  Object.defineProperties(surface, {clientWidth: {value: 20}, clientHeight: {value: 10}});
  draw();
  assert.deepEqual(ctx.drawImage.mock.calls[0].arguments, [bitmap, 0, 0, 20, 10]);
  assert.deepEqual(ctx.moveTo.mock.calls.map(c => c.arguments), [[1, 2]]);
  assert.deepEqual(ctx.lineTo.mock.calls.map(c => c.arguments), [[7, 4]]);
  surface.dispatchEvent(new window.MouseEvent('pointermove', {clientX: 4, clientY: 3}));
  draw();
  const reading = host.body.querySelector('.v2-image-reading');
  assert.equal(reading.textContent, '原图 4, 3 px · RGB 12,34,56');
  const wheel = new window.WheelEvent('wheel', {clientX: 4, clientY: 3, deltaY: -100, cancelable: true});
  surface.dispatchEvent(wheel);
  draw();
  assert.equal(wheel.defaultPrevented, true);
  assert.equal(host.body.querySelector('.v2-image-scale').textContent, '120%');
  assert.equal(reading.textContent, '原图 4, 3 px · RGB 12,34,56');
  host.body.querySelector('.v2-image-controls [aria-pressed]').click();
  ctx.lineTo.mock.resetCalls();
  draw();
  assert.equal(ctx.lineTo.mock.callCount(), 0);
  assert.equal(reading.textContent, '原图 4, 3 px · RGB 12,34,56');
  assert.match(host.body.textContent, /来自 a/);
  assert.doesNotMatch(host.body.textContent, /来自 b/);
  key('ArrowLeft');
  key('ArrowRight');
  assert.equal(load.mock.callCount(), 1);
});

test('an operator without source still has a source tab and returns to the same node', t => {
  const {host, key, openGraph} = graphFixture(t);
  openGraph('locate');
  key('Enter');
  key('ArrowRight');
  assert.match(host.body.textContent, /此节点暂无源码/);
  key('Escape');
  assert.equal(host.rows[host.active].id, 'locate');
  key('Enter');
  assert.equal(host.graphInspectorPage, 1);
});

function graphDomFixture(t) {
  const require = createRequire(import.meta.url);
  const {JSDOM} = require('../../qa/node_modules/jsdom');
  const {window} = new JSDOM();
  window.Element.prototype.scrollIntoView = () => {};
  t.after(() => window.close());
  setTestGlobal(t, 'window', window);
  const fixture = graphFixture(t, window.document);
  window.document.body.append(fixture.host.root);
  return {...fixture, window};
}

test('Studio L2 paints the circle for the selected real padC rerun target and clears it on image switch', {
  skip: !process.env.AGENTCV_PADC_QA_PROJECT || !process.env.AGENTCV_PADC_QA_NATIVE,
}, async t => {
  const {store, host, key, openGraph, window} = graphDomFixture(t);
  const project = JSON.parse(fs.readFileSync(path.join(process.env.AGENTCV_PADC_QA_PROJECT, 'manifest.agentcv.json'))).project;
  const native = JSON.parse(fs.readFileSync(process.env.AGENTCV_PADC_QA_NATIVE));
  const image = project.images[0];
  Object.assign(store.project.data, {images: [image, {id: 'other', name: 'second.bmp'}], activeId: image.id,
    purposeScheme: project.purposeScheme, algorithmRuns: native.runs});
  let draw;
  window.requestAnimationFrame = fn => { draw = fn; return 1; };
  window.cancelAnimationFrame = () => {};
  const bitmap = {};
  t.mock.method(store, 'loadImageBitmap', async () => ({width: image.width, height: image.height, bitmap}));
  const ctx = {clearRect() {}, setTransform() {}, translate() {}, scale() {}, beginPath() {}, stroke() {}, save() {},
    restore() {}, setLineDash() {}, closePath() {}, drawImage: t.mock.fn(), arc: t.mock.fn(), moveTo: t.mock.fn(), lineTo: t.mock.fn()};
  window.HTMLCanvasElement.prototype.getContext = () => ctx;
  openGraph('glue');
  key('Enter');
  await new Promise(resolve => setImmediate(resolve));
  const surface = host.body.querySelector('.v2-image-surface');
  Object.defineProperties(surface, {clientWidth: {value: image.width}, clientHeight: {value: image.height}});
  const button = text => [...host.body.querySelectorAll('button.v2-check-badge')].find(b => b.textContent.includes(text));
  assert.ok(button('crystal-01 · padA · 75.44 μm · 面积计算轮廓 / 面积等效圆 / 像素半径 R'));
  button('crystal-01 · padA').click();
  draw();
  assert.deepEqual(ctx.drawImage.mock.calls[0].arguments, [bitmap, 0, 0, image.width, image.height]);
  const [x, y, radius] = ctx.arc.mock.calls.at(-1).arguments;
  assert.deepEqual([x, y, Number(radius.toFixed(2))], [638.21, 1045.21, 37.72]);
  assert.deepEqual(ctx.lineTo.mock.calls.at(-1).arguments, [x + 37.72, y]);
  button('crystal-01 · padB').click();
  draw();
  assert.equal(ctx.arc.mock.calls.at(-1).arguments[0], 425.37);
  store.selectImage('other');
  assert.equal(button('crystal-01 · padA'), undefined);
});

function structGraphFixture(t, parameters, justification, ontology) {
  const {store, host, key} = graphDomFixture(t);
  const node = store.project.purposeScheme.operatorGraph.nodes.find(node => node.id === 'band');
  node.parameters = parameters;
  node.justification = justification;
  node.documentation = '';
  if (ontology) store.project.data.understanding = {current: {content: ontology}};
  assert.equal(key('Enter'), true);
  key('ArrowLeft');
  const cards = [...host.body.querySelectorAll('details.v2-struct-card')];
  const text = (card, selector) => card.querySelector(selector)?.textContent;
  const named = new Map(cards.map(card => [text(card, '.v2-struct-name'), card]));
  const get = name => named.get(`struct ${name}`);
  const fields = name => [...get(name).querySelectorAll('.v2-struct-field')].map(field => [
    field.textContent, field.nextElementSibling.textContent, field.nextElementSibling.nextElementSibling.textContent,
  ]);
  return {cards, names: [...named.keys()], get, fields, text, toggle: host.body.querySelector('.v2-struct-toggle')};
}

test('Module Info opens ontology objects and specifications before internal typed structs', t => {
  const {cards, names, get, fields, text, toggle} = structGraphFixture(t, {
    poseModel: {angleTrialsDeg: [-1, 0, 1], scales: [1, 2], method: 'orthogonal'},
    lidPrior: {width: 683, heightTolerance: 12, corner: {radiusPx: 54}},
    pkgPrior: {width: 708},
    decision: {pixelTolerancePx: 4, coverage: 0.8, verified: false},
    spec: {minimumClearancePx: 3},
    display: {cropHalfSize: 110},
    clearance: {nominalPx: 12.4},
    skew: {angleDeg: 2},
    containment: {weight: 0.8},
  }, {parameters: [
    {name: 'poseModel', source: 'operator-default', reason: '正交拟合使用保存的角度范围。'},
    {name: 'lidPrior', source: 'human-input', reason: '来自示教图的盖板尺寸。'},
  ]}, {
    objects: [
      {id: 'lid', name: '盖板（Lid）', ontologyType: 'PhysicalObject'},
      {id: 'pkg', name: '封装底座（Pkg）'},
    ],
    relations: [{id: 'containment', name: '底座包含盖板'}],
    defects: [{id: 'skew', name: '歪斜'}],
    quantities: [{id: 'clearance', name: '边缘间隙'}],
  });
  assert.deepEqual(names.slice(0, 4), ['struct lidPrior', 'struct pkgPrior', 'struct decision', 'struct spec']);
  assert.deepEqual(cards.map(card => card.open), [true, true, true, true, false, false, false, false, false]);
  assert.equal(text(get('lidPrior'), '.v2-struct-badge'), '本体 · 盖板（Lid）');
  assert.equal(text(get('pkgPrior'), '.v2-struct-badge'), '本体 · 封装底座（Pkg）');
  assert.equal(text(get('decision'), '.v2-struct-badge'), '判定规则');
  assert.equal(text(get('clearance'), '.v2-struct-badge'), '量测 · 边缘间隙');
  assert.equal(text(get('skew'), '.v2-struct-badge'), '缺陷 · 歪斜');
  assert.equal(text(get('containment'), '.v2-struct-badge'), '关系 · 底座包含盖板');
  assert.equal(get('display').querySelector('.v2-struct-badge').title, '仅显示·不参与分类');
  assert.equal(text(get('lidPrior'), '.v2-struct-count'), '3 字段');
  assert.equal(text(get('lidPrior'), '.v2-struct-source'), 'human-input');
  assert.equal(text(get('lidPrior'), '.v2-struct-reason'), '来自示教图的盖板尺寸。');
  assert.equal(get('poseModel').querySelector('summary').title, '正交拟合使用保存的角度范围。');
  assert.deepEqual(fields('lidPrior'), [['width', 'int', '683'], ['heightTolerance', 'int', '12'], ['corner.radiusPx', 'px', '54']]);
  assert.deepEqual(fields('decision'), [['pixelTolerancePx', 'px', '4'], ['coverage', 'ratio', '0.8'], ['verified', 'bool', 'false']]);

  assert.equal(toggle.textContent, '展开全部 (5)');
  toggle.click();
  assert.ok(cards.every(card => card.open));
  assert.equal(toggle.textContent, '折叠内部');
  assert.equal(text(get('poseModel'), '.v2-struct-source'), 'operator-default');
  assert.deepEqual(fields('poseModel'), [['angleTrialsDeg', 'deg[]', '[-1,0,1]'], ['scales', 'num[]', '[1,2]'], ['method', 'str', 'orthogonal']]);
  toggle.click();
  assert.deepEqual(cards.map(card => card.open), [true, true, true, true, false, false, false, false, false]);
});

test('Module Info groups flat values by purpose and keeps pixel guards out of thresholds', t => {
  const {cards, names, get, fields, text, toggle} = structGraphFixture(t, {
    seedLevel: 65, minWorkpieceAreaPx: 120, ringInnerPx: 4, ringOuterPx: 12,
    minRingBrightFrac: 0.19, minSideBrightFrac: 0.11, minRingContrastDelta: 8.5, minimumBandPixels: 42,
    sigma: 1.5, verbose: false,
  }, {parameters: [
    {name: 'minRingBrightFrac', source: 'agent-proposal', reason: '核对环带亮像素占比。'},
  ]});
  assert.deepEqual(names, ['struct thresholds', 'struct geometry', 'struct search', 'struct other']);
  assert.deepEqual(cards.map(card => card.open), [true, true, false, false]);
  assert.deepEqual(fields('thresholds'), [
    ['minRingBrightFrac', 'ratio', '0.19'], ['minSideBrightFrac', 'ratio', '0.11'], ['minRingContrastDelta', 'float', '8.5'],
  ]);
  assert.deepEqual(fields('geometry'), [
    ['minWorkpieceAreaPx', 'px', '120'], ['ringInnerPx', 'px', '4'], ['ringOuterPx', 'px', '12'], ['minimumBandPixels', 'px', '42'],
  ]);
  assert.deepEqual(fields('search'), [['seedLevel', 'int', '65'], ['sigma', 'float', '1.5']]);
  assert.equal(text(get('thresholds'), '.v2-struct-reason'), 'minRingBrightFrac · 核对环带亮像素占比。');
  assert.equal(toggle.textContent, '展开全部 (2)');
});

test('Module Info opens a single small flat group and hides the bulk toggle', t => {
  const {cards, fields, toggle} = structGraphFixture(t, {seedLevel: 65, sigma: 1.5});
  assert.equal(cards.length, 1);
  assert.equal(cards[0].open, true);
  assert.equal(fields('search').length, 2);
  assert.equal(toggle, null);
});

function illustratedGraphFixture(t) {
  const fixture = graphDomFixture(t);
  const node = fixture.store.project.purposeScheme.operatorGraph.nodes.find(node => node.id === 'band');
  node.description = '备用说明';
  node.documentation = [
    '# 焊缝判定原理',
    '根据**亮带占比**判定。 [测量说明](https://example.com/measurement)',
    '```html\n<button data-node-animation>切换图解</button><script>document.body.dataset.ready = "yes"</script>\n```',
    '```svg\n<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="8"/></svg>\n```',
  ].join('\n\n');
  return fixture;
}

test('Module Info renders Markdown and sandboxed HTML and SVG figures in the browser', t => {
  const {host, key, window} = illustratedGraphFixture(t);
  const openLink = t.mock.method(window, 'open', () => {});
  key('Enter');
  key('ArrowLeft');
  const layer = host.body.querySelector('[role=tabpanel]:not([hidden]) .v2-module-doc-layer');
  const body = layer.querySelector('.v2-module-doc-body');
  assert.equal(body.querySelector('.markdown-body h1').textContent, '焊缝判定原理');
  assert.match(body.querySelector('p').textContent, /^根据亮带占比判定。/);
  assert.equal(body.querySelector('p strong').textContent, '亮带占比');
  assert.doesNotMatch(host.body.textContent, /备用说明|切换图解|<button|```|^#/);
  assert.equal(body.querySelector('pre, script, svg, button'), null);

  const figures = [...body.querySelectorAll('.node-document-figure iframe')];
  assert.equal(figures.length, 2);
  assert.ok(figures.every(frame => frame.getAttribute('sandbox') === 'allow-scripts'));
  assert.ok(figures.every(frame => frame.getAttribute('referrerpolicy') === 'no-referrer'));
  assert.match(figures[0].srcdoc, /<button data-node-animation="">切换图解<\/button>/);
  assert.match(figures[0].srcdoc, /<script>document\.body\.dataset\.ready/);
  assert.equal(figures[1].dataset.format, 'svg');
  assert.match(figures[1].srcdoc, /<svg/);
  assert.deepEqual([...layer.querySelectorAll('header button')].map(button => button.textContent),
    ['动画模式', '在浏览器打开', '导出 HTML']);
  body.querySelector('a').click();
  assert.deepEqual(openLink.mock.calls[0].arguments, ['https://example.com/measurement', '_blank', 'noopener']);
});

test('Module Info L1 renders pinned project figures interactively and keeps them fixed when switching images', t => {
  const {store, host, key} = graphDomFixture(t);
  const sha = 'c'.repeat(64);
  const missingSha = 'd'.repeat(64);
  const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  store.project.data.images = [
    {id: 'img1', name: 'sample-1.bmp', width: 100, height: 100},
    {id: 'img2', name: 'sample-2.bmp', width: 100, height: 100},
  ];
  store.project.data.activeId = 'img1';
  store.project.data.resourceAssets = [{
    id: 'resource-' + sha,
    name: 'seed-original.png',
    mime: 'image/png',
    size: 68,
    sha256: sha,
    dataURL: pngDataUrl,
  }];
  const node = store.project.purposeScheme.operatorGraph.nodes.find(n => n.id === 'band');
  node.documentation = `固定参考图 \`sample-1.bmp\`。\n\n![原图搜索环](agentcv-figure:${sha})\n\n![缺失图](agentcv-figure:${missingSha})`;

  key('Enter');
  key('ArrowLeft');
  const checkL1 = () => {
    const body = host.body.querySelector('[role=tabpanel]:not([hidden]) .v2-module-doc-body');
    const interactive = body.querySelectorAll('figure.v2-inspection-image');
    assert.equal(interactive.length, 1);
    assert.equal(interactive[0].querySelector('figcaption').textContent, '原图搜索环');
    assert.ok(interactive[0].querySelector('canvas.v2-image-surface'));
    assert.match(body.textContent, /固定样本配图缺失 · dddddddddddd/);
  };
  checkL1();
  // Switching active image leaves L1 pinned figures intact
  store.project.data.activeId = 'img2';
  store.emitChange('active-image-changed');
  checkL1();
  assert.equal(typeof host.showDocumentationFigures, 'function');
  key('Escape');
  assert.equal(host.showDocumentationFigures, null);
});

test('Graph projection clearly explains when no flowchart has been formed yet', async t => {
  const {store, host} = graphDomFixture(t);
  store.project.data.purposeScheme = null;
  store.project.data.images = [];
  store.project.data.activeId = null;

  const emptyReply = await store.executeSlashCommand('/graph');
  assert.match(emptyReply.text, /尚未形成流程图/);
  host.render();
  assert.match(host.titleEl.textContent, /尚未形成流程图/);
  assert.ok(host.body.querySelector('.v2-graph-empty'));
  assert.match(host.body.textContent, /当前项目还没有检测方案流程图/);
  assert.match(host.body.textContent, /尚未导入原图 · 0 个方案节点/);
  assert.deepEqual([...host.footer.querySelectorAll('.v2-tui-hint')].map(el => el.textContent), ['Esc 返回画布']);

  store.project.data.images = [{id: 'a', name: 'sample.bmp', width: 100, height: 100}];
  store.project.data.activeId = 'a';
  host.render();
  assert.match(host.body.textContent, /已导入 1 张原图 · 0 个方案节点/);
  assert.match(host.body.textContent, /继续在右侧终端标注或描述检测目标/);
});

test('Ontology view distinguishes blank state, reviews pending drafts, and never fakes defects from scheme categories', async t => {
  const {store, host} = graphDomFixture(t);
  const quoted = [];
  host.onQuoteToken = token => quoted.push(token);
  store.project.data.understanding = undefined;
  store.project.data.purposeScheme.classificationSpec = {
    categories: [{id: 'ng', label: '假性分类'}],
  };

  store.setProjection('ontology');
  assert.match(host.titleEl.textContent, /尚未建立本体/);
  assert.ok(host.body.querySelector('.v2-graph-empty'));
  assert.doesNotMatch(host.body.textContent, /假性分类/);

  // Clicking define CTA triggers /define, returns to stage, and quotes the propose_ontology prompt
  host.body.querySelector('.v2-ontology-confirm').click();
  assert.equal(store.directive, 'define');
  assert.equal(store.projection, 'stage');
  assert.match(quoted.at(-1) || '', /propose_ontology/);

  // Reopen ontology view before Agent submits a pending draft -> view updates live with pending review banner
  store.setProjection('ontology');
  await store._handleMcpRequest({
    method: 'tools/call',
    params: {
      name: 'propose_ontology',
      arguments: {
        reason: '建立初版对象与量测',
        patch: {
          goal: '检测焊缝与胶点位置。',
          sources: [{id: 's1', kind: 'human', ref: '标注 #1', text: '金属框内缘为基准'}],
          objects: [{id: 'o1', name: 'Kovar 内缘', description: '金属框内侧边界', state: 'known', sourceIds: ['s1']}],
        },
      },
    },
  });
  assert.ok(host.body.querySelector('.v2-ontology-pending'));
  assert.match(host.body.textContent, /待核对本体草案/);
  assert.match(host.body.textContent, /Kovar 内缘/);
  assert.match(host.body.textContent, /SOURCES/);

  // Human clicks confirm -> promotes to rev.1 and removes pending banner
  host.body.querySelector('.v2-ontology-confirm').click();
  assert.equal(host.body.querySelector('.v2-ontology-pending'), null);
  assert.match(host.titleEl.textContent, /rev\.1/);
  assert.match(host.body.textContent, /Kovar 内缘/);
});

test('Ontology explorer renders framework overview, interactive causal graph, item inspector, and 7-section list', async t => {
  const {store, host} = graphDomFixture(t);
  const quoted = [];
  host.onQuoteToken = token => quoted.push(token);

  await store._handleMcpRequest({
    method: 'tools/call',
    params: {
      name: 'propose_ontology',
      arguments: {
        reason: '建立晶振胶点与枕座本体',
        content: {
          goal: '离线量测晶振腔内胶点尺寸、位置垂距与枕座暗脊。',
          sources: [
            {id: 's-human', kind: 'human', ref: '画布标注 #7/#12', text: '圆标注为胶点 padA，垂距至 Kovar 上内缘'},
            {id: 's-doc', kind: 'document', ref: '工艺说明 v1', text: '胶点不得越过金属内框'},
          ],
          objects: [
            {id: 'o-pkg', name: '晶振封装', description: '单颗视野内的金属封帽器件', state: 'known', sourceIds: ['s-human']},
            {id: 'o-rim', name: 'Kovar 内缘', description: '亮环内侧边界', parentId: 'o-pkg', state: 'known', sourceIds: ['s-human'], observability: {status: 'visible', visualProxy: '高反光亮环内边界'}},
            {id: 'o-glue', name: 'padA 胶点', description: '右上焊盘暗色导电胶团', parentId: 'o-pkg', state: 'known', sourceIds: ['s-human']},
          ],
          relations: [
            {id: 'r-inside', name: '胶点位于框内', description: 'padA 位于 Kovar 内缘内部', state: 'known', sourceIds: ['s-doc'], subjectId: 'o-glue', objectId: 'o-rim', predicate: '位于内部'},
          ],
          quantities: [
            {id: 'q-dist', name: '上内缘垂距', description: 'padA 质心到 Kovar 上内缘垂直距离', state: 'known', sourceIds: ['s-human'], subjectIds: ['o-glue'], referenceIds: ['o-rim'], relationId: 'r-inside', unit: 'px'},
          ],
          defects: [
            {id: 'd-touch', name: '胶点触框', description: '胶点越过金属框内缘', state: 'assumed', sourceIds: ['s-doc'], subjectIds: ['o-glue', 'o-rim'], quantityIds: ['q-dist'], relationIds: ['r-inside']},
          ],
          conditions: [
            {id: 'c-fov', name: '三颗同倍率视野', description: '每图固定三颗同向晶振', state: 'assumed', sourceIds: ['s-human'], aboutIds: ['o-pkg'], requiredForAcceptance: true},
          ],
          nuisanceFactors: [
            {id: 'n-glare', name: '腔体反光', description: '焊盘高反光不判缺陷', state: 'known', sourceIds: ['s-human'], aboutIds: ['o-glue']},
          ],
          questions: [
            {id: 'u-um', name: '是否换算物理微米', description: '待确认 μm/px 标定系数', state: 'unresolved', sourceIds: ['s-human'], aboutIds: ['q-dist']},
          ],
        },
      },
    },
  });
  store.confirmOntologyProposal(store.project.data.understanding.pending.id);
  store.setProjection('ontology');
  await host.ontologyExplorer.ready;

  // 1. Slim 1-bar chrome with 3 tabs; right drawer stays hidden until a user clicks an item (full-bleed canvas!)
  assert.ok(host.body.querySelector('.v2-ont-topbar'));
  assert.equal(host.body.querySelector('.v2-ont-drawer').hidden, true);

  // 2. ELKjs DOWN ERD layout: 1 compound container (o-pkg) + 2 leaf entity cards (o-rim, o-glue) + 1 orthogonal relation edge
  assert.equal(host.body.querySelectorAll('.v2-erd-group').length, 1);
  assert.equal(host.body.querySelectorAll('.v2-erd-card').length, 2);
  assert.equal(host.body.querySelectorAll('.v2-erd-edge').length, 1);
  assert.equal(host.body.querySelectorAll('.v2-erd-edge-label').length, 1);

  // Clicking embedded quantity row inside padA card opens the slide-over drawer, highlights cards, and draws reference arc
  const qRow = host.body.querySelector('.v2-erd-row[data-entry-id="q-dist"]');
  assert.ok(qRow);
  qRow.click();
  const insp = host.body.querySelector('.v2-ont-drawer');
  assert.equal(insp.hidden, false);
  assert.ok(qRow.classList.contains('is-selected'));
  assert.ok(host.body.querySelector('.v2-erd-card[data-card-id="o-glue"]').classList.contains('is-connected'));
  assert.ok(host.body.querySelector('.v2-erd-card[data-card-id="o-rim"]').classList.contains('is-connected'));
  assert.equal(host.body.querySelectorAll('.v2-erd-ref-arc').length, 1);

  // Drawer shows full details, unit, upstream/downstream jumps, and cited source text
  assert.match(insp.textContent, /上内缘垂距/);
  assert.match(insp.textContent, /px/);
  assert.match(insp.textContent, /圆标注为胶点 padA/);

  // Jumping via drawer chip selects target entity card and updates drawer
  const rimJump = [...insp.querySelectorAll('.v2-ont-jump-chip')].find(b => b.textContent.includes('Kovar 内缘'));
  assert.ok(rimJump);
  rimJump.click();
  assert.ok(host.body.querySelector('.v2-erd-card[data-card-id="o-rim"]').classList.contains('is-selected'));
  assert.match(insp.textContent, /高反光亮环内边界/);

  // Tab 2 (框架总览) renders full un-truncated goal, open questions, conditions, and sources
  host.body.querySelector('.v2-ont-tab[data-mode="framework"]').click();
  assert.equal(host.body.querySelector('.v2-ont-framework-pane').hidden, false);
  assert.match(host.body.querySelector('.v2-ont-goal-text').textContent, /离线量测晶振腔内胶点/);
  assert.match(host.body.querySelector('.v2-ont-framework-pane').textContent, /是否换算物理微米/);
  assert.match(host.body.querySelector('.v2-ont-framework-pane').textContent, /三颗同倍率视野/);

  // Tab 3 (清单) shows dedicated 7 sections + filter chips without mixing relations into objects
  host.body.querySelector('.v2-ont-tab[data-mode="list"]').click();
  assert.equal(host.body.querySelector('.v2-ont-graph-pane').hidden, true);
  assert.equal(host.body.querySelector('.v2-ont-list-pane').hidden, false);
  assert.equal(host.body.querySelector('.v2-ont-chip[data-kind="objects"] .v2-ont-chip-count').textContent, '3');
  assert.equal(host.body.querySelector('.v2-ont-chip[data-kind="relations"] .v2-ont-chip-count').textContent, '1');
  assert.equal(host.body.querySelectorAll('.v2-ont-list-section[data-kind="objects"] .v2-ont-list-row').length, 3);
  assert.equal(host.body.querySelectorAll('.v2-ont-list-section[data-kind="relations"] .v2-ont-list-row').length, 1);

  // Quoting selected ontology item sends structured reference to terminal
  host.body.querySelector('.v2-ont-insp-actions .v2-ontology-confirm').click();
  assert.equal(store.projection, 'stage');
  assert.match(quoted.at(-1) || '', /Kovar 内缘.*\[o-rim\]/);
});

test('Module Info releases loaded Tauri previews on close and pending previews after render re-entry', async t => {
  const {store, host, key, window} = illustratedGraphFixture(t);
  setTestGlobal(t, 'isTauri', true);
  const pending = [];
  const invoke = t.mock.fn((command, args) => {
    if (command === 'create_visual_preview') {
      return new Promise(resolve => pending.push(resolve));
    }
    return Promise.resolve();
  });
  window.__TAURI_INTERNALS__ = {invoke};
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const prepare = id => ({id, url: `agentcv-preview://localhost/${id}`});
  const calls = command => invoke.mock.calls.filter(call => call.arguments[0] === command)
    .map(call => call.arguments[1]);

  key('Enter');
  assert.equal(pending.length, 0);
  key('ArrowLeft');
  const [oldHtml, oldSvg] = host.body.querySelectorAll('iframe');
  assert.equal(oldHtml.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(oldHtml.hasAttribute('srcdoc'), false);
  assert.match(calls('create_visual_preview')[0].document, /data-node-animation/);
  assert.match(calls('create_visual_preview')[1].document, /<svg/);
  pending[0](prepare('old-html'));
  await settle();
  assert.equal(oldHtml.src, prepare('old-html').url);

  store.emitChange('run-completed');
  assert.deepEqual(calls('release_visual_preview'), [{id: 'old-html'}]);
  for (const [index, id] of [[1, 'old-svg'], [2, 'current-html'], [3, 'current-svg']]) pending[index](prepare(id));
  await settle();
  assert.equal(oldSvg.hasAttribute('src'), false);
  assert.deepEqual([...host.body.querySelectorAll('iframe')].map(frame => frame.src),
    ['current-html', 'current-svg'].map(id => prepare(id).url));
  assert.deepEqual(calls('release_visual_preview'), [{id: 'old-html'}, {id: 'old-svg'}]);
  host.body.querySelector('.markdown-body a').click();
  assert.deepEqual(calls('open_auth_url'), [{url: 'https://example.com/measurement'}]);
  const [animate, open, save] = host.body.querySelectorAll('.v2-module-doc-head button');
  for (const button of [animate, open, save]) await button.onclick();
  const [animation, article] = calls('open_node_article');
  assert.equal(animation.print, false);
  assert.match(animation.document, /<body><button data-node-animation/);
  assert.equal(article.print, false);
  assert.match(article.document, /<main>[\s\S]*<h1>焊缝判定原理<\/h1>/);
  assert.equal(calls('save_node_article')[0].document, article.document);

  key('Escape');
  assert.equal(host.body.querySelector('iframe'), null);
  assert.deepEqual(calls('release_visual_preview').map(({id}) => id),
    ['old-html', 'old-svg', 'current-html', 'current-svg']);
});

test('unmounting Module Info releases both ready and late Tauri previews', async t => {
  const {host, key, window} = illustratedGraphFixture(t);
  setTestGlobal(t, 'isTauri', true);
  setTestGlobal(t, 'MutationObserver', window.MutationObserver);
  const releases = [];
  let finishSvg;
  window.__TAURI_INTERNALS__ = {invoke: async (command, args) => {
    if (command === 'release_visual_preview') {
      releases.push(args.id);
    } else if (args.document.includes('<svg')) {
      return new Promise(resolve => { finishSvg = resolve; });
    } else {
      return {id: 'html', url: 'agentcv-preview://localhost/html'};
    }
  }};
  key('Enter');
  key('ArrowLeft');
  await new Promise(resolve => setImmediate(resolve));
  const [html, svg] = host.body.querySelectorAll('iframe');
  assert.equal(html.src, 'agentcv-preview://localhost/html');
  host.root.remove();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(releases, ['html']);
  finishSvg({id: 'svg', url: 'agentcv-preview://localhost/svg'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(releases, ['html', 'svg']);
  assert.equal(svg.hasAttribute('src'), false);
});

test('Module Info loads archived measurements for the active image without changing the stage step', async t => {
  const {store, host, key} = graphFixture(t);
  store.project.data.algorithmRuns = [];
  const recordRef = {path: '/tmp/saved-unit.json'};
  const unit = {unitId: 'unit-a', imageIds: ['a'], recordRef, runIds: ['archived-band']};
  store.project.data.datasetExecutions = [{id: 'archive', units: [unit]}];
  const previousTauri = globalThis.isTauri;
  const previousWindow = globalThis.window;
  globalThis.isTauri = true;
  globalThis.window = {__TAURI_INTERNALS__: {invoke: t.mock.fn(async () => ({
    executionId: 'archive', record: unit, runs: [
      {runId: 'archived-band', schemeNodeId: 'band', status: 'SUCCEEDED', durationMs: 10.2, result: {brightFrac: 0.2}},
    ],
  }))}};
  t.after(() => {
    globalThis.isTauri = previousTauri;
    globalThis.window = previousWindow;
  });

  key('Enter');
  assert.match(host.body.textContent, /正在读取本图的实算记录/);
  key('ArrowRight');
  key('ArrowLeft');
  key('ArrowRight');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.graphInspectorPage, 2);
  assert.equal(window.__TAURI_INTERNALS__.invoke.mock.callCount(), 1);
  assert.deepEqual(window.__TAURI_INTERNALS__.invoke.mock.calls[0].arguments.slice(0, 2),
    ['read_inspection_unit', {reference: recordRef}]);
  assert.match(host.body.textContent, /10\.2 ms.*L2 本图实测对照 · a\.bmp.*20\.0%/s);
  assert.equal(store.activeStepNodeId, null);
  assert.equal(store.projection, 'graph');
});

test('Module Info scrolls independently and two Escape presses return through the selected flowchart node', t => {
  const {store, host, key} = graphFixture(t);
  key('Enter');
  key('c');
  for (const down of ['j', 'ArrowDown']) assert.equal(key(down), true);
  assert.ok(host.body.scrollTop > 0);
  for (const up of ['k', 'ArrowUp']) assert.equal(key(up), true);
  assert.equal(host.body.scrollTop, 0);
  assert.equal(host.graphInspectorNodeId, 'band');

  assert.equal(key('Escape'), true);
  assert.equal(host.graphInspectorNodeId, null);
  assert.equal(host.graphInspectorPage, 1);
  assert.equal(store.projection, 'graph');
  assert.equal(host.rows[host.active].id, 'band');
  assert.equal(host.detail.hidden, false);
  assert.doesNotMatch(host.root.textContent, /L[123] |复制代码/);
  key('Escape', {repeat: true});
  assert.equal(store.projection, 'graph');
  assert.equal(key('Escape'), true);
  assert.equal(store.projection, 'stage');
});

test('outside clicks preserve Module Info, and projection changes, project loads and the back button close it', t => {
  const {store, host, key, openGraph, quote, doc} = graphFixture(t);
  const band = host.rows.find(row => row.id === 'band');
  band.element.dispatchEvent(new Event('dblclick'));
  assert.equal(host.graphInspectorNodeId, 'band');
  key('c');
  doc.dispatchEvent(new Event('pointerdown'));
  assert.equal(host.graphInspectorNodeId, 'band');
  assert.equal(host.graphInspectorPage, 2);
  assert.equal(store.projection, 'graph');

  store.setProjection('history');
  assert.equal(host.graphInspectorNodeId, null);
  assert.equal(host.graphInspectorPage, 1);

  openGraph();
  key('Enter');
  key('c');
  store.emitChange('project-loaded');
  assert.equal(host.graphInspectorNodeId, null);
  assert.equal(host.graphInspectorPage, 1);

  openGraph();
  key('Enter');
  key('q');
  assert.equal(quote.mock.calls[0].arguments[0], '[node:band]');
  assert.equal(host.graphInspectorNodeId, 'band');
  const [actions] = projectionElements(host.body, 'v2-node-detail-actions');
  const backButton = actions.children.find(button => button.textContent === '← 返回流程图 (Esc)');
  backButton.onclick();
  assert.equal(host.graphInspectorNodeId, null);
  assert.equal(store.projection, 'graph');

  openGraph('scheme::input');
  key('Enter');
  assert.equal(store.projection, 'stage');
  assert.equal(store.activeStepNodeId, null);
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

test('inspection view separates annotated board from clean original run, live-follows batch units, and returns cleanly', () => {
  const store = new SessionStore();
  store.project.data.images = [
    {id: 'ref', name: 'template.bmp', width: 512, height: 512},
    {id: 'i1', name: 'ok_01.bmp', width: 512, height: 512},
    {id: 'i2', name: 'ng_02.bmp', width: 512, height: 512},
    {id: 'i3', name: 'ok_03.bmp', width: 512, height: 512},
  ];
  store.project.data.purposeScheme = {execution: {referenceInputs: {template: 'ref'}}};
  store.project.data.activeId = 'i2';
  store.addHumanMark('i2', {kind: 'line', ends: [{x: 10, y: 20}, {x: 100, y: 20}]});
  store.setActiveStep('02a');
  store.externalPreview = {name: 'cmp.png', path: '/tmp/cmp.png', dataURL: png};
  store.layout = {mode: 'SPLIT', divider: 0.5, opacity: 0.45, rightImageId: 'i1', raster: null, contactIds: null};

  // Next eligible original skips fixed reference input and advances off the annotated image
  assert.deepEqual(store.getEligibleInspectionImages().map(i => i.id), ['i1', 'i2', 'i3']);
  assert.equal(store.nextInspectionImage(1)?.id, 'i3');

  // Starting a batch run exits external preview & comparison, remembers annotated board, mutes draft marks, and switches to clean L0+L3
  store._beginInspectionView({batch: true});
  assert.equal(store.externalPreview, null);
  assert.equal(store.layout.mode, 'IN_PLACE');
  assert.equal(store.inspectionCleanView, true);
  assert.equal(store.activeStepNodeId, null);
  assert.equal(store.lastAnnotatedImageId, 'i2');
  assert.equal(store.getHumanMarks('i2').length, 1);

  // Batch live streaming follows each completed unit across original images
  const followEpoch = store.navEpoch;
  const tracker = {lastImageId: null, displayedId: null, lastPaintAt: 0};
  const first = store._followBatchUnit({status: 'RUNNING', processed: 1, total: 3, units: [{imageIds: ['i1']}]}, followEpoch, tracker);
  assert.equal(first, 'i1');
  assert.equal(store.activeImage().id, 'i1');

  // If user manually switches image mid-batch, stream respects manual focus and stops hijacking
  store.selectImage('i3', {fromUser: true});
  const blocked = store._followBatchUnit({status: 'RUNNING', processed: 2, total: 3, units: [{imageIds: ['i2']}]}, followEpoch, tracker);
  assert.equal(blocked, null);
  assert.equal(store.activeImage().id, 'i3');

  // One-click return jumps back to annotated board image and restores L1/L2 visibility
  const returned = store.returnToAnnotatedImage();
  assert.equal(returned?.id, 'i2');
  assert.equal(store.activeImage().id, 'i2');
  assert.equal(store.inspectionCleanView, false);
});

test('VisionStage mutes L1/L2 hit-testing during clean inspection view and restores on drawing tool or layer toggle', () => {
  const {store, stage, key} = drawingStage();
  const mark = store.addHumanMark('a', {kind: 'point', p: {x: 40, y: 40}});
  assert.equal(stage._hitTestHumanMark('a', {x: 40, y: 40}), mark);

  store.setInspectionCleanView(true);
  assert.equal(stage._hitTestHumanMark('a', {x: 40, y: 40}), null);

  // Toggling L1 while in clean inspection view restores L1 in a single click
  stage.toggleLayer('L1');
  assert.equal(store.inspectionCleanView, false);
  assert.equal(store.layerVisibility.L1, true);
  assert.equal(stage._hitTestHumanMark('a', {x: 40, y: 40}), mark);

  // Switching to any drawing tool also exits clean inspection view immediately
  store.setInspectionCleanView(true);
  key('l');
  assert.equal(store.inspectionCleanView, false);
  assert.equal(stage.tool, 'line');
});

test('/keys and /explain commands build node formula prompts and toggle keybar', async () => {
  const store = new SessionStore();
  store.project.data.images = [{id: 'img1', name: '未焊_23.bmp', width: 1280, height: 1024}];
  store.project.data.activeId = 'img1';
  store.project.data.purposeScheme = {
    operatorGraph: {
      nodes: [
        {id: 'shared_preprocess', title: '共用预处理'},
        {id: 'unweld_analysis', title: '焊缝未焊检测', code: 'result = {"brightFrac": 0.14}'},
      ],
      edges: [{from: 'shared_preprocess', to: 'unweld_analysis'}],
    },
  };
  let keybarEvents = 0;
  let explained = null;
  store.addEventListener('toggle-keybar', () => { keybarEvents++; });
  store.addEventListener('explain-node', e => { explained = e.detail; });

  const keysRes = await store.executeSlashCommand('/keys');
  assert.equal(keysRes.ok, true);
  assert.equal(keybarEvents, 1);
  assert.match(keysRes.text, /\[ \/ \]/);

  const expRes = await store.executeSlashCommand('/explain unweld');
  assert.equal(expRes.ok, true);
  assert.equal(expRes.nodeId, 'unweld_analysis');
  assert.match(explained.prompt, /\[node:unweld_analysis\]/);
  assert.match(explained.prompt, /\[img:未焊_23\.bmp\]/);
  assert.match(explained.prompt, /数学公式/);
});

test('VisionStage cycles images with ASCII and Chinese brackets without binding ArrowLeft/ArrowRight and toggles keybar with ?', () => {
  const {store, stage, key} = drawingStage();
  store.project.data.images = [
    {id: 'a', name: 'a.bmp', width: 1024, height: 1024},
    {id: 'b', name: 'b.bmp', width: 1024, height: 1024},
    {id: 'c', name: 'c.bmp', width: 1024, height: 1024},
  ];
  store.project.data.activeId = 'c';
  let toggled = 0;
  stage.toggleKeybar = () => { toggled++; };

  assert.equal(key('ArrowRight'), false);
  assert.equal(store.activeImage().id, 'c');
  for (const [symbol, id] of [[']', 'a'], ['【', 'c'], ['】', 'a'], ['[', 'c']]) {
    assert.equal(key(symbol), true);
    assert.equal(store.activeImage().id, id);
  }
  assert.equal(stage.handleStageKeydown({key: 'Process', code: 'BracketRight', preventDefault() {}}), true);
  assert.equal(store.activeImage().id, 'a');
  assert.equal(stage.handleStageKeydown({key: 'Unidentified', code: 'BracketLeft', preventDefault() {}}), true);
  assert.equal(store.activeImage().id, 'c');
  assert.equal(key('?'), true);
  assert.equal(toggled, 1);
});

test('MCP updates a single Rust operator and publishes the project edit', async t => {
  const {store} = graphFixture(t);
  const changes = t.mock.fn();
  store.addEventListener('change', changes);
  const {tools} = await store._handleMcpRequest({method: 'tools/list'});
  assert.deepEqual(tools.find(tool => tool.name === 'compile_rust_operator').inputSchema.required, ['code']);
  const update = args => store._handleMcpRequest({method: 'tools/call', params: {
    name: 'update_scheme_node', arguments: {node_id: 'band', ...args},
  }});
  const node = store.project.purposeScheme.operatorGraph.nodes[1];
  const inputs = structuredClone(node.inputs);
  const code = 'fn run(_: &mut Context) -> Result<(), String> { Ok(()) }';
  const reply = await update({code, parameters: {limit: 42}, documentation: '原生检测'});
  assert.equal(JSON.parse(reply.content[0].text).language, 'rust');
  assert.equal(node.code, code);
  assert.deepEqual(node.parameters, {limit: 42});
  assert.equal(node.documentation, '原生检测');
  assert.equal(node.title, '焊缝检测');
  assert.deepEqual(node.inputs, inputs);
  assert.equal(store.project.dirty, true);
  assert.ok(changes.mock.calls.some(({arguments: [event]}) => event.detail?.kind === 'scheme-node-updated'));
  await assert.rejects(update({language: 'other', code: 'invalid'}), /language/);
  assert.equal(node.code, code);
  await update({language: 'python', code: 'result = 42'});
  assert.equal(node.language, 'python');
});

test('Module Info shows all weld ring measurements and labels Rust source', t => {
  const {store, host, key} = graphFixture(t);
  const run = store.project.data.algorithmRuns[0];
  run.language = 'rust';
  run.result = {
    ringBrightFraction: 0.81, minSideBrightFraction: 0.42, ringContrastDelta: 12.3,
    thresholds: {minRingBrightFrac: 0.85}, ringMean: 55.5, interiorMedian: 43.2, workpieceBbox: [6, 7, 80, 90],
  };
  assert.equal(key('Enter'), true);
  assert.equal(key('c'), true);
  for (const text of ['81.0% · 下限 85.0%', '42.0%', '12.3', '55.5', '43.2', 'workpieceBbox', '执行源码 · Rust (rust-dylib)']) {
    assert.ok(host.body.textContent.includes(text), text);
  }
});

test('MCP compile forwards the source to Tauri and surfaces compiler diagnostics', async t => {
  const result = {ok: true, cached: true, compileMs: 0, sha256: 'abc'};
  const invoke = t.mock.fn(async (name, {code}) => {
    assert.equal(name, 'compile_rust_operator');
    if (code === 'broken') throw 'error: expected expression\n --> operator.rs:2:13';
    return result;
  });
  setTestGlobal(t, 'window', {__TAURI_INTERNALS__: {invoke}});
  const store = new SessionStore();
  const compile = code => store._handleMcpRequest({method: 'tools/call', params: {
    name: 'compile_rust_operator', arguments: {code},
  }});
  const source = 'fn run(_: &mut Context) -> Result<(), String> { Ok(()) }';
  assert.deepEqual(JSON.parse((await compile(source)).content[0].text), result);
  assert.deepEqual(invoke.mock.calls[0].arguments.slice(0, 2), ['compile_rust_operator', {code: source}]);
  const failed = await compile('broken');
  assert.equal(failed.isError, true);
  assert.match(failed.content[0].text, /operator\.rs:2:13/);
});
