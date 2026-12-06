import test from 'node:test';
import assert from 'node:assert/strict';
import {createOsc8Tracker, GhosttyPane} from '../src/v2/ghostty-pane.js';
import {SessionStore, V2_MCP_TOOLS} from '../src/v2/session-store.js';

const label = '查看 ROI 修正前后对比';
const uri = 'file:///tmp/ROI%20%E5%AF%B9%E6%AF%94.png';

test('OSC 8 survives split UTF-8, CSI, OSC and both terminators', () => {
  const tracker = createOsc8Tracker();
  const decoder = new TextDecoder();
  const bytes = new TextEncoder().encode(
    `prefix\x1b]8;id=roi;${uri}\x1b\\\x1b[34m查看  ROI\x1b]0;ignored\x07 修正前后对比\x1b[0m\x1b]8;;\x07suffix`,
  );
  for (const byte of bytes) tracker.ingest(decoder.decode(Uint8Array.of(byte), {stream: true}));
  assert.equal(tracker.resolve(label), uri);
  assert.equal(tracker.resolve('  修正前后对比  '), uri);
  assert.equal(tracker.resolve('查看 ROI'), uri);
  assert.equal(tracker.resolve('prefix ' + label + ' suffix'), uri);
  assert.equal(tracker.resolve('ignored'), null);
  assert.equal(tracker.resolve('查'), null);
});

test('OSC 8 resolves completed links by most recent exact label and retains 200 entries', () => {
  const tracker = createOsc8Tracker();
  const add = (text, target) => tracker.ingest(`\x1b]8;;${target}\x07${text}\x1b]8;;\x1b\\`);
  add(label, uri);
  tracker.ingest('\x1b]8;;file:///tmp/new.png\x07' + label);
  assert.equal(tracker.resolve(label), uri);
  tracker.ingest('\x1b]8;;\x07');
  assert.equal(tracker.resolve(label), 'file:///tmp/new.png');
  for (let i = 0; i < 200; i++) add(`entry ${i}`, `file:///tmp/${i}.png`);
  assert.equal(tracker.resolve(label), null);
  assert.equal(tracker.resolve('entry 199'), 'file:///tmp/199.png');
});

function terminalRow(parts, isWrapped = false) {
  const cells = [];
  for (const [text, id = 0] of parts) {
    for (const char of text) {
      const width = /\p{Script=Han}/u.test(char) ? 2 : 1;
      cells.push({getChars: () => char, getHyperlinkId: () => id, getWidth: () => width});
      if (width === 2) cells.push({getWidth: () => 0, getHyperlinkId: () => 0});
    }
  }
  return {length: cells.length, getCell: col => cells[col], isWrapped};
}

function linkFixture(rows, tracker) {
  const calls = [];
  let provider;
  const pane = Object.assign(Object.create(GhosttyPane.prototype), {
    term: {
      buffer: {active: {getLine: y => rows[y]}},
      registerLinkProvider(value) { provider = value; },
    },
    pty: {osc8: tracker},
    onOpenExternalLink: (...args) => calls.push(args),
    store: {handleTerminalLinkJump: (...args) => calls.push(args)},
  });
  pane._installLinkProvider();
  return {provider, calls};
}

test('provider stitches OSC 8 rows and dispatches bare files without shadowing visual tokens', () => {
  const tracker = createOsc8Tracker();
  tracker.ingest(`\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`);
  tracker.ingest('\x1b]8;;file:///tmp/other.png\x07修正前后对比\x1b]8;;\x07');
  const rows = [
    terminalRow([['>', 0], ['查看 ROI ', 1], [' ']]),
    terminalRow([['修正前后对比', 1]], true),
    terminalRow([['圖 [img:/tmp/sample.png] /tmp/foo.png. "/Users/me/a b.pdf" file:///tmp/a%20b.txt /tmp/foo.png.exe']]),
  ];
  const {provider, calls} = linkFixture(rows, tracker);
  provider.provideLinks(1, ([link]) => {
    assert.equal(link.text, label);
    assert.deepEqual(link.range, {start: {x: 1, y: 0}, end: {x: 11, y: 1}});
    link.activate({});
    link.activate({ctrlKey: true});
  });
  provider.provideLinks(2, links => {
    assert.deepEqual(links.map(link => link.text).sort(),
      ['/Users/me/a b.pdf', '/tmp/foo.png', '[img:/tmp/sample.png]', 'file:///tmp/a%20b.txt'].sort());
    assert.equal(links[0].range.start.x, 3);
    links.find(link => link.text === '/tmp/foo.png').activate({});
  });
  assert.deepEqual(calls, [[uri, {external: false}], [uri, {external: true}], ['/tmp/foo.png', {external: false}]]);
});

function assertRowLink(provider, y, expectedText, start, end) {
  let links;
  provider.provideLinks(y, result => { links = result; });
  assert.equal(links?.length, 1, `row ${y}`);
  const [link] = links;
  assert.equal(link.text, expectedText);
  assert.deepEqual(link.range, {start: {x: start, y}, end: {x: end, y}});
  return link;
}

test('both rows of a Codex hard-wrapped file path open the full path', () => {
  const head = '/Users/liangshiben/13-cv/output/roi1-pkg-bottom-edge-';
  const tail = 'comparison.png';
  const path = head + tail;
  const {provider, calls} = linkFixture([
    terminalRow([[`  修正前后对比 (${head}    `]]),
    terminalRow([[`  ${tail})    `]]),
  ]);
  assertRowLink(provider, 1, path, 2, 15).activate({metaKey: true});
  assertRowLink(provider, 0, path, 16, 16 + head.length - 1).activate({});
  assert.deepEqual(calls, [[path, {external: true}], [path, {external: false}]]);
});

test('both rows of a Codex hard-wrapped AgentCV diff jump to the full token', () => {
  const head = '[diff:未焊_20250520044431821.bmp|';
  const tail = '10_2.bmp]';
  const token = head + tail;
  const {provider, calls} = linkFixture([
    terminalRow([[`  对比请看 ${head}    `]]),
    terminalRow([[`  ${tail}    `]]),
  ]);
  assertRowLink(provider, 0, token, 11, 11 + head.length + 2 - 1).activate({});
  assertRowLink(provider, 1, token, 2, 10).activate({ctrlKey: true});
  assert.deepEqual(calls, [[token, {openNew: false}], [token, {openNew: true}]]);
});

test('quoted file slices span four rows and start at the nearest bullet', () => {
  const path = '/tmp/quoted dir/roi-comparison.pdf';
  const {provider, calls} = linkFixture([
    terminalRow([['Unrelated "/tmp/']]),
    terminalRow([['  • "/tmp/quoted dir/  ']]),
    terminalRow([['    roi-  ']]),
    terminalRow([['  comparison  ']]),
    terminalRow([['  .pdf"  ']]),
  ]);
  for (const [y, start, end] of [[1, 5, 20], [2, 4, 7], [3, 2, 11], [4, 2, 5]]) {
    assertRowLink(provider, y, path, start, end).activate({});
  }
  assert.deepEqual(calls, Array.from({length: 4}, () => [path, {external: false}]));
});

test('paragraph boundaries stop partial paths from stitching into the next block', () => {
  for (const boundary of ['    ', '  • ', '  › ', '  ─', '  └']) {
    const {provider} = linkFixture([
      terminalRow([['  (/tmp/unfinished-']]),
      terminalRow([[boundary]]),
      terminalRow([['  image.png)']]),
    ]);
    for (const y of [0, 2]) provider.provideLinks(y, links => assert.equal(links, undefined));
  }
});

test('file detection preserves a complete one-row path and defers to OSC 8', () => {
  const path = '/tmp/image.png';
  const tracker = createOsc8Tracker();
  tracker.ingest(`\x1b]8;;${uri}\x07${path}\x1b]8;;\x07`);
  const {provider, calls} = linkFixture([
    terminalRow([['prefix']]),
    terminalRow([['  '], [path, 1], ['    ']]),
    terminalRow([['  next sentence']]),
  ], tracker);
  assertRowLink(provider, 1, path, 2, 15).activate({});
  assert.deepEqual(calls, [[uri, {external: false}]]);

  const plain = linkFixture([
    terminalRow([['prefix']]),
    terminalRow([[`  ${path}    `]]),
    terminalRow([['  next sentence']]),
  ]);
  assertRowLink(plain.provider, 1, path, 2, 15).activate({});
  assert.deepEqual(plain.calls, [[path, {external: false}]]);
});

test('issue reporting advertises local writes and existing companion annotations stay compatible', async () => {
  const {tools} = await new SessionStore()._handleMcpRequest({method: 'tools/list'});
  assert.equal(tools, V2_MCP_TOOLS);
  assert.ok(tools.some(tool => tool.name === 'reload_project'));
  for (const tool of tools) {
    const writes = ['report_issue_case', 'record_visual_issue', 'save_project', 'run_inspection', 'set_node_documentation', 'register_documentation_figure', 'propose_ontology'].includes(tool.name);
    assert.deepEqual(tool.annotations, {
      readOnlyHint: !writes, destructiveHint: false, idempotentHint: !writes || ['register_documentation_figure', 'set_node_documentation'].includes(tool.name), openWorldHint: false,
    }, tool.name);
  }
});

test('reload_project restores the image, mark anchors and step against the new project IDs', async () => {
  const store = new SessionStore();
  await assert.rejects(store.reloadProject(), /当前无已打开的项目路径/);
  store.projectPath = '/tmp/example.agentcv';
  store.projectTitle = 'example';
  store.project.data.images = [{id: 'old', name: 'sample.png'}];
  store.project.data.activeId = 'old';
  store.activeStepNodeId = 'measure';
  store.humanMarks.set('old', [{id: 'mark-1', number: 4, revision: '1', imageId: 'old'}]);
  store.openProjectByPath = async (path, {restore}) => {
    assert.equal(path, '/tmp/example.agentcv');
    store.project.data.images = [{id: 'other', name: 'other.png'}, {id: 'new', name: 'sample.png'}];
    store.project.data.activeId = 'other';
    store.project.data.purposeScheme = {operatorGraph: {nodes: [{id: 'measure'}]}};
    store.activeStepNodeId = null;
    store.humanMarks.clear();
    store.restoreProjectSessionState(restore);
  };
  const result = await store._handleMcpRequest({method: 'tools/call', params: {name: 'reload_project'}});
  assert.deepEqual(JSON.parse(result.content[0].text), {
    ok: true, project: 'example', path: '/tmp/example.agentcv', imageCount: 2,
    activeImage: {id: 'new', name: 'sample.png'},
  });
  assert.equal(store.activeStepNodeId, 'measure');
  assert.equal(store.getHumanMarks('new')[0].imageId, 'new');
  assert.equal(store.allocator.next(store.imageRefOf(store.activeImage())), 5);
});

test('terminal files route through native commands and navigation cancels pending previews', async t => {
  const previousTauri = globalThis.isTauri;
  const previousWindow = globalThis.window;
  t.after(() => {
    globalThis.isTauri = previousTauri;
    globalThis.window = previousWindow;
  });
  globalThis.isTauri = true;
  const preview = {name: 'ROI 对比.png', path: '/tmp/ROI 对比.png', dataURL: 'data:image/png;base64,AA=='};
  const calls = [];
  let finishRead;
  globalThis.window = {__TAURI_INTERNALS__: {
    invoke(command, args) {
      calls.push([command, args]);
      if (command === 'ghostty_read_preview_image') return new Promise(resolve => { finishRead = resolve; });
    },
  }};
  const store = new SessionStore();
  store.setProjection('graph');
  const events = [];
  store.addEventListener('external-preview-changed', event => events.push(event.detail.preview));
  const first = store.openTerminalLink(uri);
  finishRead(preview);
  assert.equal((await first).ok, true);
  assert.equal(store.projection, 'stage');
  assert.equal(store.externalPreview, preview);
  assert.equal((await store.openTerminalLink(uri, {external: true})).ok, true);
  const url = 'https://example.com/path.png';
  assert.equal((await store.openTerminalLink(url)).ok, true);
  const pending = store.openTerminalLink(uri);
  store.setActiveStep('measure');
  finishRead(preview);
  assert.equal((await pending).ok, false);
  assert.equal(store.externalPreview, null);
  assert.deepEqual(events, [preview, null]);
  assert.deepEqual(calls, [
    ['ghostty_read_preview_image', {path: preview.path}],
    ['ghostty_open_target', {target: uri}],
    ['ghostty_open_target', {target: url}],
    ['ghostty_read_preview_image', {path: preview.path}],
  ]);
});
