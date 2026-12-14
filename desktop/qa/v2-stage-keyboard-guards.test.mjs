import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {SessionStore} from '../src/v2/session-store.js';
import {VisionStage} from '../src/v2/vision-stage.js';
import {ProjectionHost} from '../src/v2/projections.js';
import {
  blurNonModalButton,
  handleWorkbenchCaptureKeydown,
  handleWorkbenchSingleKeydown,
  isEditableTarget,
  shouldBlockWorkbenchKeydown,
} from '../src/v2/keyboard-guards.js';

const require = createRequire(import.meta.url);
const {JSDOM} = require('../../qa/node_modules/jsdom');

function installDom(t) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    HTMLElement: globalThis.HTMLElement,
    KeyboardEvent: globalThis.KeyboardEvent,
    ResizeObserver: globalThis.ResizeObserver,
  };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };

  const noop = () => {};
  const ctxStub = {
    save: noop, restore: noop, scale: noop, fillRect: noop, drawImage: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop,
    rect: noop, clip: noop, fill: noop, stroke: noop, strokeRect: noop,
    setLineDash: noop, fillText: noop, measureText: () => ({width: 24}),
    getImageData: () => ({data: new Uint8ClampedArray(4)}),
  };
  const proto = dom.window.HTMLCanvasElement.prototype;
  const prevGetContext = proto.getContext;
  proto.getContext = () => ctxStub;

  t.after(() => {
    proto.getContext = prevGetContext;
    for (const [k, v] of Object.entries(prev)) globalThis[k] = v;
    dom.window.close();
  });
  return dom;
}

function makeStageFixture(t, opts = {}) {
  const dom = installDom(t);
  const store = new SessionStore();
  store.project.data.images = opts.images ?? [
    {id: 'img-1', name: 'a.bmp', width: 400, height: 300},
    {id: 'img-2', name: 'b.bmp', width: 400, height: 300},
  ];
  store.project.data.activeId = store.project.data.images[0]?.id ?? null;
  store.project.data.purposeScheme = opts.purposeScheme ?? {
    id: 'scheme-1',
    operatorGraph: {
      nodes: [{id: 'step-a', title: '定位检测'}],
      edges: [],
    },
  };

  let runCurrentCalls = 0;
  const onRunCurrent = opts.onRunCurrent ?? (() => { runCurrentCalls++; });
  const stage = new VisionStage({
    store,
    ...(opts.omitOnRunCurrent ? {} : {onRunCurrent}),
  });
  Object.defineProperty(stage.canvas, 'clientWidth', {value: 600, configurable: true});
  Object.defineProperty(stage.canvas, 'clientHeight', {value: 400, configurable: true});
  stage.canvas.getBoundingClientRect = () => ({left: 0, top: 0, width: 600, height: 400});
  stage.primaryFrame = {bitmap: {width: 400, height: 300}, width: 400, height: 300};
  stage.primaryFrameImage = store.activeImage();
  stage.camera = {x: 100, y: 50, scale: 1, fitted: false};
  stage._renderStepBar();
  dom.window.document.getElementById('root').append(stage.root);

  return {dom, store, stage, getRunCalls: () => runCurrentCalls};
}

function makeKeyEvent(dom, init = {}) {
  return new dom.window.KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
}

test('Space triggers onRunCurrent with preventDefault, blocks re-entry, and falls back cleanly', async t => {
  let resolveRun;
  let calls = 0;
  const {dom, stage} = makeStageFixture(t, {
    onRunCurrent: () => {
      calls++;
      return new Promise(r => { resolveRun = r; });
    },
  });

  const e1 = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  assert.equal(stage.handleStageKeydown(e1), true);
  assert.equal(e1.defaultPrevented, true);
  assert.equal(calls, 1);
  assert.equal(stage.spaceDown, undefined);
  assert.notEqual(stage.canvas.style.cursor, 'grab');

  // While previous async runCurrent promise is still pending, another Space must not double-trigger
  const e2 = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  assert.equal(stage.handleStageKeydown(e2), true);
  assert.equal(e2.defaultPrevented, true);
  assert.equal(calls, 1);

  resolveRun();
  await Promise.resolve();

  // Also matches physical code === 'Space' even if key is blank
  const e3 = makeKeyEvent(dom, {key: '', code: 'Space'});
  assert.equal(stage.handleStageKeydown(e3), true);
  assert.equal(e3.defaultPrevented, true);
  assert.equal(calls, 2);
  resolveRun();
  await Promise.resolve();

  // When onRunCurrent is omitted, VisionStage falls back to store.runInspection('current')
  const f2 = makeStageFixture(t, {omitOnRunCurrent: true});
  const scopes = [];
  f2.store.runInspection = async scope => {
    scopes.push(scope);
    return {ok: true, text: '完成'};
  };
  const e4 = makeKeyEvent(f2.dom, {key: ' ', code: 'Space'});
  assert.equal(f2.stage.handleStageKeydown(e4), true);
  assert.equal(e4.defaultPrevented, true);
  assert.deepEqual(scopes, ['current']);
});

test('Space ignores repeat, modifiers, busy, drawing/drag states, externalPreview, and missing image', t => {
  const {dom, store, stage, getRunCalls} = makeStageFixture(t);

  // Repeat keydown: preventDefault without running
  const rep = makeKeyEvent(dom, {key: ' ', code: 'Space', repeat: true});
  assert.equal(stage.handleStageKeydown(rep), true);
  assert.equal(rep.defaultPrevented, true);
  assert.equal(getRunCalls(), 0);

  // Modifier combinations never trigger run
  for (const mod of [{shiftKey: true}, {metaKey: true}, {ctrlKey: true}, {altKey: true}]) {
    const ev = makeKeyEvent(dom, {key: ' ', code: 'Space', ...mod});
    assert.equal(stage.handleStageKeydown(ev), false);
    assert.equal(ev.defaultPrevented, false);
  }
  assert.equal(getRunCalls(), 0);

  // Busy state: preventDefault, silent no-op
  store.busy = true;
  const busyEv = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  assert.equal(stage.handleStageKeydown(busyEv), true);
  assert.equal(busyEv.defaultPrevented, true);
  assert.equal(getRunCalls(), 0);
  store.busy = false;

  // Drawing / dragging / curtain states: preventDefault, silent no-op
  for (const [prop, val] of [
    ['draft', {kind: 'polygon', vertices: [{x: 10, y: 10}]}],
    ['markDrag', {mark: {id: 'm1'}}],
    ['panDrag', {sx: 0, sy: 0, cx: 0, cy: 0}],
    ['curtainDrag', true],
  ]) {
    stage[prop] = val;
    const ev = makeKeyEvent(dom, {key: ' ', code: 'Space'});
    assert.equal(stage.handleStageKeydown(ev), true, prop);
    assert.equal(ev.defaultPrevented, true, prop);
    stage[prop] = prop === 'curtainDrag' ? false : null;
  }
  assert.equal(getRunCalls(), 0);

  // externalPreview: preventDefault, silent no-op (Esc still clears preview)
  store.externalPreview = {name: 'cmp.png', path: '/tmp/cmp.png', dataURL: 'data:image/png;base64,'};
  const extEv = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  assert.equal(stage.handleStageKeydown(extEv), true);
  assert.equal(extEv.defaultPrevented, true);
  assert.equal(getRunCalls(), 0);
  store.externalPreview = null;

  // No active image: preventDefault, silent no-op
  store.project.data.images = [];
  store.project.data.activeId = null;
  const emptyEv = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  assert.equal(stage.handleStageKeydown(emptyEv), true);
  assert.equal(emptyEv.defaultPrevented, true);
  assert.equal(getRunCalls(), 0);
});

test('Space prevents focused header button click misfire and non-modal buttons blur after click while modal dialogs keep focus', t => {
  const {dom, store, stage, getRunCalls} = makeStageFixture(t);
  const doc = dom.window.document;
  const header = doc.createElement('header');
  header.className = 'v2-header';
  const prevBtn = doc.createElement('button');
  prevBtn.type = 'button';
  prevBtn.textContent = '‹';
  const batchBtn = doc.createElement('button');
  batchBtn.type = 'button';
  batchBtn.textContent = '▶▶ 连续运行';
  let batchClicks = 0;
  let prevClicks = 0;
  prevBtn.onclick = () => { prevClicks++; store.stepImage(-1); };
  batchBtn.onclick = () => { batchClicks++; };
  header.append(prevBtn, batchBtn);
  header.addEventListener('click', e => blurNonModalButton(e.target, header, doc));
  doc.getElementById('root').prepend(header);

  // Clicking header buttons blurs them immediately
  batchBtn.focus();
  batchBtn.click();
  assert.equal(batchClicks, 1);
  assert.notEqual(doc.activeElement, batchBtn);

  prevBtn.focus();
  prevBtn.click();
  assert.equal(prevClicks, 1);
  assert.notEqual(doc.activeElement, prevBtn);

  // Clicking stage toolbar / stepbar buttons blurs them immediately
  const toolBtn = stage.toolButtons.rect;
  toolBtn.focus();
  toolBtn.click();
  assert.equal(stage.tool, 'rect');
  assert.notEqual(doc.activeElement, toolBtn);

  const stepBtn = stage.stepBar.querySelector('button[data-key="node:step-a"]');
  stepBtn.focus();
  stepBtn.click();
  assert.equal(store.activeStepNodeId, 'step-a');
  assert.notEqual(doc.activeElement?.tagName, 'BUTTON');

  // Even if focus IS still on a header <button> (e.g. via Tab), pressing Space prevents default,
  // blurs the button, and triggers runCurrent instead of re-clicking the batch button.
  batchBtn.focus();
  assert.equal(doc.activeElement, batchBtn);
  let windowHandled = false;
  dom.window.addEventListener('keydown', e => {
    windowHandled = handleWorkbenchSingleKeydown(e, {store, stage, doc});
  });
  const spaceOnBtn = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  batchBtn.dispatchEvent(spaceOnBtn);
  assert.equal(windowHandled, true);
  assert.equal(spaceOnBtn.defaultPrevented, true);
  assert.equal(getRunCalls(), 1);
  assert.equal(batchClicks, 1);
  assert.notEqual(doc.activeElement, batchBtn);

  // Modal <dialog open> keeps native button focus and blocks workbench shortcuts
  const dlg = doc.createElement('dialog');
  dlg.setAttribute('open', '');
  const dlgBtn = doc.createElement('button');
  dlgBtn.type = 'button';
  dlg.append(dlgBtn);
  doc.body.append(dlg);
  dlgBtn.focus();
  assert.equal(blurNonModalButton(dlgBtn, doc.body, doc), false);
  assert.equal(doc.activeElement, dlgBtn);
  const modalEv = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  Object.defineProperty(modalEv, 'target', {value: dlgBtn});
  assert.equal(shouldBlockWorkbenchKeydown(modalEv, {store, stage, doc}), true);
  assert.equal(stage.handleStageKeydown(modalEv), false);
  assert.equal(getRunCalls(), 1);
});

test('editable targets, issueCenter, compilePopover, and ontology inspector input block single-key leakage while keeping Enter/Esc intact', t => {
  const {dom, store, stage, getRunCalls} = makeStageFixture(t);
  const doc = dom.window.document;

  // 1. isEditableTarget coverage
  const input = doc.createElement('input');
  const textarea = doc.createElement('textarea');
  const select = doc.createElement('select');
  const ceTrue = doc.createElement('div');
  ceTrue.setAttribute('contenteditable', 'true');
  const ceChild = doc.createElement('span');
  ceTrue.append(ceChild);
  const ceEmpty = doc.createElement('div');
  ceEmpty.setAttribute('contenteditable', '');
  const ceFalse = doc.createElement('div');
  ceFalse.setAttribute('contenteditable', 'false');
  ceTrue.append(ceFalse);
  const plainBtn = doc.createElement('button');
  doc.body.append(input, textarea, select, ceTrue, ceEmpty, plainBtn);

  for (const editable of [input, textarea, select, ceTrue, ceChild, ceEmpty]) {
    assert.equal(isEditableTarget(editable), true);
  }
  assert.equal(isEditableTarget(ceFalse), false);
  assert.equal(isEditableTarget(plainBtn), false);

  // 2. Editable targets block stage single-key shortcuts ([, ], Space, tool keys) without preventDefault
  const startImgId = store.activeImage().id;
  for (const target of [input, textarea, select, ceTrue, ceEmpty]) {
    target.focus();
    for (const keyInit of [
      {key: ' ', code: 'Space'},
      {key: ']', code: 'BracketRight'},
      {key: '[', code: 'BracketLeft'},
      {key: 'r', code: 'KeyR'},
      {key: 'Enter', code: 'Enter'},
    ]) {
      const ev = makeKeyEvent(dom, keyInit);
      Object.defineProperty(ev, 'target', {value: target});
      assert.equal(handleWorkbenchSingleKeydown(ev, {store, stage, doc}), false);
      assert.equal(ev.defaultPrevented, false);
    }
  }
  assert.equal(store.activeImage().id, startImgId);
  assert.equal(stage.tool, 'select');
  assert.equal(getRunCalls(), 0);

  // 3. issueCenter (including .v2-ic-reply-input) and compilePopover block leakage; Esc closes them
  const issueCenter = doc.createElement('aside');
  issueCenter.className = 'v2-issue-center';
  issueCenter.hidden = false;
  const replyInput = doc.createElement('input');
  replyInput.className = 'v2-ic-reply-input';
  issueCenter.append(replyInput);

  const compilePopover = doc.createElement('aside');
  compilePopover.className = 'v2-compile-popover';
  compilePopover.hidden = true;
  doc.body.append(issueCenter, compilePopover);

  const closeIssueCenter = () => { issueCenter.hidden = true; };
  const closeCompilePopover = () => { compilePopover.hidden = true; };

  // Focus inside .v2-ic-reply-input and on body while issueCenter is visible
  for (const target of [replyInput, doc.body]) {
    for (const keyInit of [
      {key: ' ', code: 'Space'},
      {key: ']', code: 'BracketRight'},
      {key: '[', code: 'BracketLeft'},
      {key: 'r', code: 'KeyR'},
      {key: 'Enter', code: 'Enter'},
    ]) {
      const ev = makeKeyEvent(dom, keyInit);
      Object.defineProperty(ev, 'target', {value: target});
      assert.equal(handleWorkbenchSingleKeydown(ev, {
        store, stage, issueCenter, compilePopover, closeIssueCenter, closeCompilePopover, doc,
      }), false);
      assert.equal(ev.defaultPrevented, false);
    }
  }
  assert.equal(store.activeImage().id, startImgId);
  assert.equal(getRunCalls(), 0);

  // IME composing Escape must NOT close issueCenter
  const imeEsc = makeKeyEvent(dom, {key: 'Escape', isComposing: true});
  assert.equal(handleWorkbenchCaptureKeydown(imeEsc, {
    store, stage, issueCenter, compilePopover, closeIssueCenter, closeCompilePopover,
  }), false);
  assert.equal(issueCenter.hidden, false);

  // Normal Escape closes issueCenter
  const closeIcEsc = makeKeyEvent(dom, {key: 'Escape'});
  assert.equal(handleWorkbenchCaptureKeydown(closeIcEsc, {
    store, stage, issueCenter, compilePopover, closeIssueCenter, closeCompilePopover,
  }), true);
  assert.equal(closeIcEsc.defaultPrevented, true);
  assert.equal(issueCenter.hidden, true);

  // compilePopover visible blocks stage single-key shortcuts, Esc closes it
  compilePopover.hidden = false;
  const popSpace = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  assert.equal(handleWorkbenchSingleKeydown(popSpace, {
    store, stage, issueCenter, compilePopover, closeIssueCenter, closeCompilePopover, doc,
  }), false);
  assert.equal(getRunCalls(), 0);

  const popEsc = makeKeyEvent(dom, {key: 'Escape'});
  assert.equal(handleWorkbenchCaptureKeydown(popEsc, {
    store, stage, issueCenter, compilePopover, closeIssueCenter, closeCompilePopover,
  }), true);
  assert.equal(compilePopover.hidden, true);

  // 4. Ontology explorer inspector note input (.v2-ont-insp-input) blocks ProjectionHost single-key shortcuts
  store.project.data.understanding = {
    schema: 'agentcv-understanding-1',
    revision: 1,
    pending: null,
    current: {
      revision: 1,
      content: {
        goal: '检测焊点质量',
        sources: [{id: 's1', kind: 'human', ref: '对话', text: '初始说明'}],
        objects: [{id: 'o1', name: '焊盘', description: '待确认边界', state: 'unresolved', sourceIds: ['s1']}],
        relations: [],
        quantities: [],
        defects: [],
        conditions: [],
        questions: [{id: 'q1', name: '阈值范围', description: '待确认', state: 'unresolved', sourceIds: ['s1'], aboutIds: ['o1']}],
      },
    },
    history: [],
  };
  let quoted = 0;
  const projections = new ProjectionHost({
    store,
    onQuoteToken: () => { quoted++; },
  });
  doc.getElementById('root').append(projections.root);
  store.setProjection('ontology');
  projections.ontologyExplorer.selectEntry('q1');

  const ontInput = projections.root.querySelector('.v2-ont-insp-input');
  assert.ok(ontInput, 'expected ontology inspector note input');
  ontInput.focus();
  for (const keyInit of [
    {key: 'j'},
    {key: 'k'},
    {key: 'q'},
    {key: 'd'},
    {key: '['},
    {key: ']'},
    {key: ' ', code: 'Space'},
    {key: 'Enter'},
    {key: 'Escape'},
  ]) {
    const ev = makeKeyEvent(dom, keyInit);
    Object.defineProperty(ev, 'target', {value: ontInput});
    assert.equal(handleWorkbenchSingleKeydown(ev, {store, stage, projections, doc}), false, keyInit.key);
    assert.equal(projections.handleKeydown(ev), false, keyInit.key);
    assert.equal(ev.defaultPrevented, false, keyInit.key);
  }
  assert.equal(store.projection, 'ontology');
  assert.equal(projections.ontologyExplorer.hasSelection(), true);
  assert.equal(quoted, 0);
  assert.equal(getRunCalls(), 0);

  // 5. Ghostty focus isolates all non-Esc keys, while Esc still closes open projection
  const ghostTextarea = doc.createElement('textarea');
  doc.body.append(ghostTextarea);
  const ghostSpace = makeKeyEvent(dom, {key: ' ', code: 'Space'});
  Object.defineProperty(ghostSpace, 'target', {value: ghostTextarea});
  assert.equal(handleWorkbenchSingleKeydown(ghostSpace, {store, stage, projections, inGhostty: true, doc}), false);
  assert.equal(store.projection, 'ontology');

  const ghostEsc = makeKeyEvent(dom, {key: 'Escape'});
  Object.defineProperty(ghostEsc, 'target', {value: ghostTextarea});
  assert.equal(handleWorkbenchSingleKeydown(ghostEsc, {store, stage, projections, inGhostty: true, doc}), true);
  assert.equal(projections.ontologyExplorer.hasSelection(), false);
});

test('Space no longer pans; middle/right drag, V blank drag, [ / ] cycling, and updated shortcut copy all work', async t => {
  const {dom, store, stage, getRunCalls} = makeStageFixture(t);
  const dispatchPointer = (type, init) => {
    const ev = new dom.window.Event(type, {bubbles: true, cancelable: true});
    Object.assign(ev, {pointerId: 1, button: 0, clientX: 0, clientY: 0, ...init});
    stage.canvas.dispatchEvent(ev);
  };

  // Switch to rect tool and press Space: must run (not activate pan/grab), and left-drag draws instead of panning
  stage.setTool('rect');
  const startCam = {...stage.camera};
  stage.handleStageKeydown(makeKeyEvent(dom, {key: ' ', code: 'Space'}));
  assert.equal(getRunCalls(), 1);
  assert.equal(stage.spaceDown, undefined);
  assert.equal(stage.canvas.style.cursor, 'crosshair');
  dispatchPointer('pointerdown', {button: 0, clientX: 150, clientY: 100});
  assert.equal(stage.panDrag, null);
  assert.ok(stage.draft, 'left drag in rect tool starts draft, not pan');
  dispatchPointer('pointerup', {button: 0, clientX: 150, clientY: 100});
  assert.deepEqual({x: stage.camera.x, y: stage.camera.y}, {x: startCam.x, y: startCam.y});

  // Middle-button drag pans even in rect tool
  dispatchPointer('pointerdown', {button: 1, pointerId: 2, clientX: 200, clientY: 200});
  dispatchPointer('pointermove', {button: 1, pointerId: 2, clientX: 235, clientY: 180});
  dispatchPointer('pointerup', {button: 1, pointerId: 2, clientX: 235, clientY: 180});
  assert.deepEqual({x: stage.camera.x, y: stage.camera.y}, {x: startCam.x + 35, y: startCam.y - 20});

  // Right-button drag pans
  const afterMid = {...stage.camera};
  dispatchPointer('pointerdown', {button: 2, pointerId: 3, clientX: 200, clientY: 200});
  dispatchPointer('pointermove', {button: 2, pointerId: 3, clientX: 185, clientY: 225});
  dispatchPointer('pointerup', {button: 2, pointerId: 3, clientX: 185, clientY: 225});
  assert.deepEqual({x: stage.camera.x, y: stage.camera.y}, {x: afterMid.x - 15, y: afterMid.y + 25});

  // V (select) tool left-drag on empty canvas pans
  stage.setTool('select');
  const afterRight = {...stage.camera};
  dispatchPointer('pointerdown', {button: 0, pointerId: 4, clientX: 220, clientY: 160});
  dispatchPointer('pointermove', {button: 0, pointerId: 4, clientX: 240, clientY: 190});
  dispatchPointer('pointerup', {button: 0, pointerId: 4, clientX: 240, clientY: 190});
  assert.deepEqual({x: stage.camera.x, y: stage.camera.y}, {x: afterRight.x + 20, y: afterRight.y + 30});

  // [ / ] image cycling still works
  assert.equal(store.activeImage().id, 'img-1');
  assert.equal(stage.handleStageKeydown(makeKeyEvent(dom, {key: ']'})), true);
  assert.equal(store.activeImage().id, 'img-2');
  assert.equal(stage.handleStageKeydown(makeKeyEvent(dom, {key: '['})), true);
  assert.equal(store.activeImage().id, 'img-1');

  // Keybar & /keys / /help copy reflect Space = 运行 and middle/right/V pan
  const keybarText = stage.keybar.textContent;
  assert.match(keybarText, /Space运行/);
  assert.doesNotMatch(keybarText, /Space平移/);

  const keysRes = await store.executeSlashCommand('/keys');
  assert.match(keysRes.text, /Space\s+运行本图/);
  assert.match(keysRes.text, /中键或右键拖动/);
  assert.doesNotMatch(keysRes.text, /Space.*平移/);

  const helpRes = await store.executeSlashCommand('/help');
  assert.match(helpRes.text, /Space 运行本图/);

  // Verify app-v2.js wires onRunCurrent to the exact top-bar runWithToast('current') path and removes Space keyup handler
  const appSrc = await fs.readFile(new URL('../src/v2/app-v2.js', import.meta.url), 'utf8');
  assert.match(appSrc, /runCurrentBtn\.onclick\s*=\s*\(\)\s*=>\s*runWithToast\('current'\)/);
  assert.match(appSrc, /onRunCurrent:\s*\(\)\s*=>\s*runWithToast\('current'\)/);
  assert.match(appSrc, /header\.addEventListener\('click',\s*e\s*=>\s*\{\s*blurNonModalButton\(e\.target,\s*header\);/);
  assert.doesNotMatch(appSrc, /handleStageKeyup/);
});
