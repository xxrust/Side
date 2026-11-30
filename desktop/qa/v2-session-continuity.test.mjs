import assert from 'node:assert/strict';
import test from 'node:test';
import {GhosttyPane} from '../src/v2/ghostty-pane.js';
import {SessionStore} from '../src/v2/session-store.js';

const sessionId = '019ae71e-c75d-7461-9af6-38d4d1c355f1';
const geometry = {kind: 'rect', min: {x: 2, y: 3}, max: {x: 12, y: 22}};

function imageStore(prefix) {
  const store = new SessionStore();
  store.project.data.images = [
    {id: `${prefix}-overview`, name: 'overview.png'},
    {id: `${prefix}-detail`, name: 'detail.png'},
  ];
  store.project.data.activeId = `${prefix}-overview`;
  store.project.data.purposeScheme = {operatorGraph: {nodes: [{id: 'measure'}]}};
  return store;
}

test('project session round trip rebinds L1, L2 and viewport to regenerated image IDs', () => {
  const before = imageStore('old');
  before.selectImage('old-detail');
  before.setActiveStep('measure');
  before.setCodexSessionId(sessionId);
  before.addHumanMark('old-overview', geometry);
  before.addHumanMark('old-detail', geometry, 'First');
  before.addHumanMark('old-detail', geometry, 'Second');
  const deleted = before.addHumanMark('old-detail', geometry);
  before.deleteHumanMark('old-detail', deleted.id);
  const turns = [
    {turnId: 't1', shapes: [{id: 'a1', geometry: {kind: 'polyline', vertices: [{x: 5, y: 5}, {x: 10, y: 20}]}}]},
    {turnId: 't2', shapes: []},
  ];
  before.agentTurns.set('old-detail', turns);
  before.agentTurns.set('old-overview', [turns[0]]);
  before.activeTurnByImage.set('old-detail', 't1');

  const snapshot = JSON.parse(JSON.stringify(before.exportProjectSessionState()));
  assert.deepEqual(Object.keys(snapshot.humanMarksByImage), ['overview.png', 'detail.png']);
  assert.equal(snapshot.allocatorCounters['detail.png'], 3);

  const after = imageStore('new');
  const events = new Set();
  for (const kind of ['marks-changed', 'step-changed', 'image-selected', 'presentation-applied']) {
    after.addEventListener(kind, () => events.add(kind));
  }
  after.restoreProjectSessionState(snapshot);

  assert.equal(after.activeImage().id, 'new-detail');
  assert.equal(after.activeStepNodeId, 'measure');
  assert.equal(after.codexSessionId, sessionId);
  assert.deepEqual(after.getHumanMarks('new-overview').map(mark => mark.number), [1]);
  assert.deepEqual(after.getHumanMarks('new-detail').map(mark => [mark.imageId, mark.number, mark.label]), [
    ['new-detail', 1, 'First'],
    ['new-detail', 2, 'Second'],
  ]);
  assert.match(after.getHumanMarks('new-detail')[0].uri, /^agentcv:\/\/roi\/new-detail\//);
  assert.equal(after.allocator.next(after.imageRefOf(after.activeImage())), 4);
  assert.deepEqual(after.agentTurns.get('new-overview'), [turns[0]]);
  assert.deepEqual(after.agentTurns.get('new-detail'), turns);
  assert.equal(after.activeTurnByImage.get('new-detail'), 't1');
  assert.deepEqual(events, new Set(['marks-changed', 'step-changed', 'image-selected', 'presentation-applied']));
});

test('project switching flushes the previous snapshot and automatically restores the next', async t => {
  const previousTauri = globalThis.isTauri;
  const previousWindow = globalThis.window;
  t.after(() => {
    globalThis.isTauri = previousTauri;
    globalThis.window = previousWindow;
  });

  const a = '/tmp/a.agentcv';
  const b = '/tmp/b.agentcv';
  const project = {schema: 'agentcv-workspace-0.9', images: []};
  const writes = [];
  globalThis.isTauri = true;
  globalThis.window = {__TAURI_INTERNALS__: {
    invoke(command, args) {
      if (command === 'v2_read_companion_state') {
        return Promise.resolve(JSON.stringify({
          schema: 'agentcv-v2-companion-1',
          lastProjectPath: a,
          projects: {[a]: {codexSessionId: sessionId, savedAt: 1}},
        }));
      }
      if (command === 'v2_write_companion_state') writes.push(JSON.parse(args.content));
      return Promise.resolve();
    },
  }};

  const store = new SessionStore();
  await store.loadCompanionState();
  assert.equal(store.companionState.lastProjectPath, a);
  await store._applyLoadedProject(project, a);
  assert.equal(store.codexSessionId, sessionId);
  const updatedId = '019ae71e-c75d-7461-9af6-38d4d1c355f2';
  store.setCodexSessionId(updatedId);
  await store._applyLoadedProject(project, b);
  assert.equal(writes[0].projects[a].codexSessionId, updatedId);
  assert.equal(store.codexSessionId, null);
  await store.saveCompanionState({immediate: true});
  assert.equal(writes.at(-1).lastProjectPath, b);
  assert.equal(writes.at(-1).projects[a].codexSessionId, updatedId);
  assert.equal(writes.at(-1).projects[b].codexSessionId, null);
});

test('Codex spawn spec resumes the exact conversation with cwd and MCP arguments', () => {
  const pane = Object.create(GhosttyPane.prototype);
  pane.profileSelect = {value: 'codex'};
  pane.store = {
    projectPath: '/tmp/Project A.agentcv',
    cliInfo: {codex: '/bin/codex', node: '/bin/node'},
    bridgeInfo: {mcpScript: '/app/agentcv-mcp.mjs'},
  };
  const {projectPath} = pane.store;
  const mcpArgs = [
    '-c', 'mcp_servers.agentcv.command="/bin/node"',
    '-c', 'mcp_servers.agentcv.args=["/app/agentcv-mcp.mjs"]',
    '-c', 'mcp_servers.agentcv.env_vars=["AGENTCV_BRIDGE_URL","AGENTCV_BRIDGE_TOKEN"]',
  ];
  assert.deepEqual(pane._buildSpawnSpec({resumeSessionId: sessionId}).args, [
    'resume', sessionId, '-C', projectPath, ...mcpArgs,
  ]);
  assert.deepEqual(pane._buildSpawnSpec().args, ['-C', projectPath, ...mcpArgs]);
});
