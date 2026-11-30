import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decidePresentation,
  computeTurnVisibility,
  computeFocusAccessory,
  isCommonGrid,
  canSyncSplitCameras,
  computeBounds,
  isValidGeometry,
  LAYER_KIND,
} from '../src/v2/co-annotation-router.js';
import {planLazyPixelPayload} from '../src/v2/visual-ref-protocol.js';

const IMG_A = {assetId: 'img-a', revision: 'sha-a', frame: 0, cameraId: 'cam0', width: 2048, height: 1536};
const IMG_B = {assetId: 'img-b', revision: 'sha-b', frame: 0, cameraId: 'cam0', width: 2048, height: 1536};
const IMG_C = {assetId: 'img-c', revision: 'sha-c', frame: 0, cameraId: 'cam0', width: 2048, height: 1536};

const BASE_ORIGIN = {
  projectId: 'p1',
  tabId: 'main',
  paneId: 'primary',
  base: IMG_A,
  navEpoch: 3,
  intentEpoch: 1,
  presentationSlot: 5,
};

const BASE_VIEWPORT = {
  ...BASE_ORIGIN,
  pinned: false,
  schemeFingerprint: 'fp-v1',
  visibleSourceRect: {minX: 0, minY: 0, maxX: 2048, maxY: 1536},
  cameraScale: 0.5,
  paneWidth: 960,
  paneHeight: 720,
};

test('the six shared primitives validate and contribute source bounds', () => {
  const a = {x: 10, y: 20}, b = {x: 30, y: 50}, c = {x: 40, y: 10};
  const cases = [
    [{kind: 'point', p: a}, [10, 20, 11, 21], {p: {x: Infinity, y: 20}}],
    [{kind: 'line', ends: [a, b]}, [10, 20, 30, 50], {ends: [a, a]}],
    [{kind: 'polyline', vertices: [a, b, c]}, [10, 10, 40, 50], {vertices: [a]}],
    [{kind: 'rect', min: a, max: b}, [10, 20, 30, 50], {max: a}],
    [{kind: 'polygon', vertices: [a, b, c]}, [10, 10, 40, 50], {vertices: [a, b]}],
    [{kind: 'circle', center: a, r: 5.5}, [4.5, 14.5, 15.5, 25.5], {r: 0}],
  ];
  for (const [geometry, bounds, invalid] of cases) {
    assert.equal(isValidGeometry(geometry), true, geometry.kind);
    assert.equal(isValidGeometry({...geometry, ...invalid}), false, geometry.kind);
    const {minX, minY, maxX, maxY} = computeBounds([{geometry}]);
    assert.deepEqual([minX, minY, maxX, maxY], bounds, geometry.kind);
  }
  assert.equal(isValidGeometry({kind: 'circle', center: a, r: Infinity}), false);
  assert.equal(isValidGeometry({kind: 'circle', center: {x: 10, y: NaN}, r: 5}), false);
});

test('point, circle and polyline marks produce padded native crops', () => {
  const geometries = [
    {kind: 'point', p: {x: 100, y: 200}},
    {kind: 'circle', center: {x: 8, y: 280}, r: 20},
    {kind: 'polyline', vertices: [{x: 120, y: 130}, {x: 180, y: 160}, {x: 155, y: 230}]},
  ];
  const expected = [
    {x: 83, y: 183, width: 34, height: 34},
    {x: 0, y: 244, width: 44, height: 72},
    {x: 104, y: 114, width: 92, height: 132},
  ];
  const marks = geometries.map((geometry, i) => ({id: `m${i + 1}`, number: i + 1, geometry}));
  const plan = planLazyPixelPayload(IMG_A, marks);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.geometryManifest.map(mark => mark.cropOrigin), expected);
  assert.deepEqual(plan.crops.filter(crop => crop.kind === 'roi-crop'), expected.map((crop, i) => ({
    ...crop, kind: 'roi-crop', label: `#${i + 1}`, markNumbers: [i + 1], tileIndex: 0,
  })));
});

test('polyline bounds include every vertex and validation requires two distinct finite points', () => {
  const first = {x: 4, y: 9};
  const geometry = {kind: 'polyline', vertices: [first, {x: -3, y: 17}, {x: 13, y: 5}, first]};
  assert.equal(isValidGeometry(geometry), true);
  assert.deepEqual(computeBounds([{geometry}]), {
    minX: -3, minY: 5, maxX: 13, maxY: 17, width: 16, height: 12, cx: 5, cy: 11,
  });
  for (const vertices of [[first], [first, {...first}], [first, {x: 0, y: Infinity}], [first, , first]]) {
    assert.equal(isValidGeometry({kind: 'polyline', vertices}), false);
  }
});

test('Rule 7: same image + Agent vector marks -> IN_PLACE (never opens a new tab/image)', () => {
  const decision = decidePresentation(BASE_VIEWPORT, {windowActive: true}, {
    eventId: 'ev-1',
    trigger: 'ASYNC',
    bundle: {
      turnId: 't1',
      base: IMG_A,
      subjects: [IMG_A],
      origin: BASE_ORIGIN,
      outputs: [{
        id: 'o1',
        layer: LAYER_KIND.L2,
        kind: 'vector',
        shapes: [{geometry: {kind: 'rect', min: {x: 400, y: 300}, max: {x: 700, y: 600}}}],
      }],
    },
  });
  assert.equal(decision.disposition, 'APPLY');
  assert.equal(decision.layout, 'IN_PLACE');
  assert.equal(decision.camera, 'KEEP');
  assert.equal(decision.accessory.kind, 'NONE');
});

test('Rule 1 (Anti-Hijack): user switched image or is drawing polygon -> CHIP, never hijacks canvas', () => {
  const switchedViewport = {...BASE_VIEWPORT, base: IMG_B, navEpoch: 4};
  const d1 = decidePresentation(switchedViewport, {windowActive: true}, {
    eventId: 'ev-2',
    trigger: 'ASYNC',
    bundle: {
      turnId: 't2',
      base: IMG_A,
      subjects: [IMG_A],
      origin: BASE_ORIGIN,
      outputs: [{id: 'o2', layer: LAYER_KIND.L2, kind: 'vector', shapes: [{geometry: {kind: 'point', p: {x: 100, y: 100}}}]}],
    },
  });
  assert.equal(d1.disposition, 'CHIP');
  assert.equal(d1.reason, 'ANTI_HIJACK');

  const d2 = decidePresentation(BASE_VIEWPORT, {windowActive: true, geometryDraft: true}, {
    eventId: 'ev-3',
    trigger: 'ASYNC',
    bundle: {
      turnId: 't3',
      base: IMG_A,
      subjects: [IMG_A],
      origin: BASE_ORIGIN,
      outputs: [{id: 'o3', layer: LAYER_KIND.L2, kind: 'vector', shapes: [{geometry: {kind: 'point', p: {x: 10, y: 10}}}]}],
    },
  });
  assert.equal(d2.disposition, 'CHIP');
});

test('Rule 5 & 6: verified commonGrid mask -> BLEND 45%; edge map -> CURTAIN 50%; uncertified warp -> SPLIT', () => {
  const maskOut = {
    id: 'm1',
    layer: LAYER_KIND.L4,
    kind: 'raster',
    semanticType: 'binary-mask',
    width: 2048,
    height: 1536,
    registration: {kind: 'identity', verified: true, offsetX: 0, offsetY: 0},
  };
  assert.equal(isCommonGrid(IMG_A, maskOut), true);
  const dBlend = decidePresentation(BASE_VIEWPORT, {windowActive: true}, {
    trigger: 'ASYNC',
    bundle: {turnId: 't4', base: IMG_A, subjects: [IMG_A], origin: BASE_ORIGIN, outputs: [maskOut]},
  });
  assert.equal(dBlend.layout, 'BLEND');
  assert.equal(dBlend.opacity, 0.45);
  assert.equal(dBlend.sampling, 'nearest');

  const edgeOut = {...maskOut, id: 'e1', semanticType: 'edge-map'};
  const dCurtain = decidePresentation(BASE_VIEWPORT, {windowActive: true}, {
    trigger: 'ASYNC',
    bundle: {turnId: 't5', base: IMG_A, subjects: [IMG_A], origin: BASE_ORIGIN, outputs: [edgeOut]},
  });
  assert.equal(dCurtain.layout, 'CURTAIN');
  assert.equal(dCurtain.divider, 0.5);

  // Same-sized unregistered warp MUST NOT blend or curtain — must SPLIT with independent cameras
  const warpOut = {...maskOut, id: 'w1', semanticType: 'binary-mask', registration: {kind: 'homography', verified: false}};
  assert.equal(isCommonGrid(IMG_A, warpOut), false);
  const dWarp = decidePresentation(BASE_VIEWPORT, {windowActive: true}, {
    trigger: 'ASYNC',
    bundle: {turnId: 't6', base: IMG_A, subjects: [IMG_A], origin: BASE_ORIGIN, outputs: [warpOut]},
  });
  assert.equal(dWarp.layout, 'SPLIT');
  assert.equal(dWarp.syncCameras, false);
});

test('Rule 3 & 4: 2 subjects -> SPLIT; >= 3 subjects -> CONTACT filmstrip preserving main canvas', () => {
  const dSplit = decidePresentation(BASE_VIEWPORT, {windowActive: true}, {
    trigger: 'JUMP',
    bundle: {
      turnId: 't7',
      base: IMG_A,
      subjects: [IMG_A, IMG_B],
      registration: {kind: 'similarity', verified: true, scale: 1},
      origin: BASE_ORIGIN,
      outputs: [],
    },
  });
  assert.equal(dSplit.disposition, 'APPLY');
  assert.equal(dSplit.layout, 'SPLIT');
  assert.equal(dSplit.syncCameras, true);
  assert.equal(canSyncSplitCameras({kind: 'similarity', verified: true, scale: 1}), true);
  assert.equal(canSyncSplitCameras({kind: 'homography', verified: true}), false);

  const dContact = decidePresentation(BASE_VIEWPORT, {windowActive: true}, {
    trigger: 'JUMP',
    bundle: {turnId: 't8', base: IMG_A, subjects: [IMG_A, IMG_B, IMG_C], origin: BASE_ORIGIN, outputs: []},
  });
  assert.equal(dContact.layout, 'CONTACT');
  assert.equal(dContact.camera, 'KEEP');
  assert.equal(dContact.subjects.length, 3);
});

test('Rule 2: OPEN_TAB occurs ONLY on explicit OPEN_NEW or JUMP against pinned snapshot', () => {
  const pinnedVp = {...BASE_VIEWPORT, pinned: true};
  const dPinnedJump = decidePresentation(pinnedVp, {windowActive: true}, {
    trigger: 'JUMP',
    bundle: {turnId: 't9', base: IMG_B, subjects: [IMG_B], origin: BASE_ORIGIN, outputs: []},
  });
  assert.equal(dPinnedJump.disposition, 'OPEN_TAB');

  const dAsyncPinned = decidePresentation(pinnedVp, {windowActive: true}, {
    trigger: 'ASYNC',
    bundle: {turnId: 't10', base: IMG_A, subjects: [IMG_A], origin: BASE_ORIGIN, outputs: []},
  });
  assert.equal(dAsyncPinned.disposition, 'CHIP');
});

test('Multi-turn visibility (100% active, 20% prev ghost, earlier archived) & PiP Loupe / Edge Locator', () => {
  const vis = computeTurnVisibility([{turnId: 't1'}, {turnId: 't2'}, {turnId: 't3'}], 't3');
  assert.deepEqual(vis.map(v => [v.turnId, v.state, v.opacity]), [
    ['t1', 'ARCHIVED', 0],
    ['t2', 'GHOST', 0.2],
    ['t3', 'ACTIVE', 1],
  ]);

  const micro = computeFocusAccessory({
    targetBounds: {minX: 100, minY: 100, maxX: 120, maxY: 120, width: 20, height: 20, cx: 110, cy: 110},
    visibleSourceRect: {minX: 0, minY: 0, maxX: 2048, maxY: 1536},
    cameraScale: 0.5, // projected 10px <= 48px
    paneWidth: 960,
    paneHeight: 720,
  });
  assert.equal(micro.kind, 'LOUPE');
  assert.equal(micro.corner, 'BR'); // farthest from top-left target

  const offscreen = computeFocusAccessory({
    targetBounds: {minX: 1900, minY: 500, maxX: 1980, maxY: 580, width: 80, height: 80, cx: 1940, cy: 540},
    visibleSourceRect: {minX: 0, minY: 0, maxX: 1000, maxY: 1000},
    cameraScale: 1,
    paneWidth: 960,
    paneHeight: 720,
  });
  assert.equal(offscreen.kind, 'LOCATOR');
  assert.equal(offscreen.edge, 'right');
});
