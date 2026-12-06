import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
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
    '-c', 'mcp_servers.agentcv.tool_timeout_sec=900',
  ];
  assert.deepEqual(pane._buildSpawnSpec({resumeSessionId: sessionId}).args, [
    'resume', sessionId, '-C', projectPath, ...mcpArgs,
  ]);
  assert.deepEqual(pane._buildSpawnSpec().args, ['-C', projectPath, ...mcpArgs]);
});

test('saved packages open and resume without requiring additional writable roots', async () => {
  const pane = Object.create(GhosttyPane.prototype);
  pane.profileSelect = {value:'codex'};
  const cwd = '/Library/Application Support/AgentCV/workspaces/project-a';
  for (const path of [cwd + '/padC-离线测量.agentcv', '/Volumes/工程/padC.agentcv']) {
    const store = new SessionStore();
    store.agentDirectory = async () => cwd;
    pane.store = store;
    store.cliInfo = {codex:'/bin/codex'};
    await store._applyLoadedProject({path, project:{name:'padC',schema:'agentcv-workspace-0.9',images:[]}});
    for (const resumeSessionId of [null, sessionId]) {
      const spec = pane._buildSpawnSpec({resumeSessionId});
      assert.deepEqual(spec.args, [...(resumeSessionId ? ['resume', sessionId] : []), '-C', cwd]);
      assert.equal(spec.env.AGENTCV_PROJECT_PATH, path);
    }
  }
});

test('two identically named drafts get different directories and reject messages from a previous activation', async () => {
  const store = new SessionStore();
  store.agentDirectory = async id => '/workspaces/' + id;
  await store.executeSlashCommand('/new-project 相同名称');
  const projectA = structuredClone(store.project.data);
  const cwdA = store.agentCwd, scopeA = store.bridgeScope;
  await store.executeSlashCommand('/new-project 相同名称');
  const cwdB = store.agentCwd, scopeB = store.bridgeScope;
  assert.notEqual(cwdA, cwdB);
  assert.notEqual(scopeA, scopeB);
  const request = {channel:'cli', payload:{raw:'/define'}};
  await assert.rejects(store.dispatchBridgeRequest({...request,scope:scopeA}), /已.*切换/);
  assert.equal(store.directive, null);
  await store.dispatchBridgeRequest({...request,scope:scopeB});
  assert.equal(store.directive, 'define');
  await store._applyLoadedProject(projectA, '/tmp/已改名.agentcv');
  assert.equal(store.agentCwd, cwdA);
  assert.notEqual(store.bridgeScope, scopeA);
  await assert.rejects(store.dispatchBridgeRequest({...request,scope:scopeA}), /已.*切换/);
});

test('first save preserves live terminal identity and persists workspace id across file renames', async t => {
  const oldWindow = globalThis.window, oldTauri = globalThis.isTauri;
  t.after(()=>{globalThis.window=oldWindow;globalThis.isTauri=oldTauri;});
  globalThis.isTauri = true;
  let document;
  globalThis.window={__TAURI_INTERNALS__:{invoke:async (name,args)=>{
    if (name==='project_agent_workspace') return '/test/'+args.workspaceId;
    if (name==='save_project_document') {
      document=JSON.parse(args.content);return '/tmp/A.agentcv';
    }
  }}};
  const store=new SessionStore();
  await store.newProject('A');
  const scope=store.bridgeScope, cwd=store.agentCwd;
  await store.saveProject();
  assert.equal(store.bridgeScope,scope);
  assert.equal(store.agentCwd,cwd);
  assert.equal(document.agentWorkspaceId,store.project.data.agentWorkspaceId);
  await store.newProject('B');
  await store._applyLoadedProject(document,'/tmp/renamed.agentcv');
  assert.equal(store.agentCwd,cwd);
  await store.saveCompanionState({immediate:true});
});

test('an older open finishing after /new cannot reattach its document', async t => {
  const oldWindow = globalThis.window, oldTauri = globalThis.isTauri;
  t.after(()=>{globalThis.window=oldWindow;globalThis.isTauri=oldTauri;});
  let release;
  globalThis.isTauri=true;
  globalThis.window={__TAURI_INTERNALS__:{invoke:async name=>{
    if(name==='open_project_document') return new Promise(resolve=>{release=resolve;});
    if(name==='project_agent_workspace') return '/test/B';
  }}};
  const store=new SessionStore();
  const pending=store.openProjectByPath('/tmp/A.agentcv');
  await store.newProject('B');
  release({project:{schema:'agentcv-workspace-0.9',images:[]},path:'/tmp/A.agentcv'});
  await assert.rejects(pending,/取代/);
  assert.equal(store.projectTitle,'B');
});

test('a fresh conversation rejects earlier threads from the same second and threads from another cwd', async () => {
  const {latestProjectThread} = await import('../scripts/project-codex-session.mjs');
  const cwd = process.cwd();
  const since = 1800000000100;
  const thread = (time, dir = cwd) => {
    const hex = time.toString(16).padStart(12, '0');
    const id = hex.slice(0, 8) + '-' + hex.slice(8) + '-7000-8000-000000000000';
    return {id, cwd:dir, createdAt:Math.floor(time / 1000), source:'cli'};
  };
  const before = thread(since - 1);
  const after = thread(since + 1);
  const other = thread(since + 2, '/');
  assert.equal(latestProjectThread([before, other], cwd, since), null);
  assert.equal(latestProjectThread([before, other, after], cwd, since), after.id);
});

test('rapid switches retire an in-flight PTY and only start the last requested project', async t => {
  const previousWindow = globalThis.window, previousTauri = globalThis.isTauri;
  t.after(() => { globalThis.window = previousWindow; globalThis.isTauri = previousTauri; });
  const pane = Object.create(GhosttyPane.prototype);
  Object.assign(pane, {
    term:{writeln() {}, clear() {}}, projectBtn:{}, profileSelect:{value:'shell'},
    spawnSequence:0, spawnQueue:Promise.resolve(), _listenPtyEvents:async () => {}, _resetPtyDraft() {},
    store:{bridgeScope:'A', agentCwd:'/A', ensureAgentDirectory() { return this.agentCwd; }},
  });
  const started = Promise.withResolvers();
  const first = Promise.withResolvers();
  const spawns = [], killed = [];
  globalThis.isTauri = true;
  globalThis.window = {__TAURI_INTERNALS__:{invoke:async (name, args) => {
    if (name === 'ghostty_pty_kill') killed.push(args.sessionId);
    if (name === 'ghostty_pty_spawn') {
      spawns.push(args.cwd);
      if (args.cwd === '/A') { started.resolve(args.sessionId); await first.promise; }
    }
  }}};
  pane.spawnPty();
  const oldId = await started.promise;
  pane.store.bridgeScope = 'B';
  pane.store.agentCwd = '/B';
  pane.spawnPty();
  assert.equal(pane.pty.exited, true);
  pane.store.bridgeScope = 'C';
  pane.store.agentCwd = '/C';
  const switched = pane.spawnPty();
  first.resolve();
  await switched;
  assert.deepEqual(spawns, ['/A', '/C']);
  assert.deepEqual(killed, [oldId]);
  assert.equal(pane.pty.projectPath, '/C');
});

test('agy and claude profiles prepare workspace MCP configs and wire claude --mcp-config', async t => {
  const previousWindow = globalThis.window, previousTauri = globalThis.isTauri;
  t.after(() => { globalThis.window = previousWindow; globalThis.isTauri = previousTauri; });
  const written = [];
  globalThis.isTauri = true;
  globalThis.window = {__TAURI_INTERNALS__: {invoke: async (name, args) => {
    if (name === 'ghostty_write_agent_mcp') {
      written.push(args);
      return args.profile === 'claude' ? `${args.cwd}/.agents/claude-mcp.json` : `${args.cwd}/.agents/plugins/agentcv/mcp_config.json`;
    }
  }}};
  const pane = Object.create(GhosttyPane.prototype);
  pane.profileSelect = {value: 'agy'};
  pane.store = {
    bridgeScope: 'scope-1',
    agentCwd: '/ws/proj-1',
    projectPath: '/tmp/padC.agentcv',
    cliInfo: {agy: '/bin/agy', claude: '/bin/claude', node: '/bin/node'},
    bridgeInfo: {url: 'http://127.0.0.1:9999', token: 'tok', mcpScript: '/app/agentcv-mcp.mjs', cliScript: '/app/agentcv-cli.mjs'},
  };

  const agyConfig = await pane._prepareAgentMcpConfig('/ws/proj-1', 'agy');
  assert.equal(agyConfig, '/ws/proj-1/.agents/plugins/agentcv/mcp_config.json');
  assert.deepEqual(written[0], {
    cwd: '/ws/proj-1',
    profile: 'agy',
    node: '/bin/node',
    mcpScript: '/app/agentcv-mcp.mjs',
    bridgeUrl: 'http://127.0.0.1:9999/scope-1',
    bridgeToken: 'tok',
    cliScript: '/app/agentcv-cli.mjs',
    projectPath: '/tmp/padC.agentcv',
  });
  const agySpec = pane._buildSpawnSpec({mcpConfigPath: agyConfig});
  assert.equal(agySpec.command, '/bin/agy');
  assert.deepEqual(agySpec.args, ['--dangerously-skip-permissions']);
  assert.equal(agySpec.env.AGENTCV_BRIDGE_URL, 'http://127.0.0.1:9999/scope-1');
  const agyResumeSpec = pane._buildSpawnSpec({mcpConfigPath: agyConfig, resumeAgy: true});
  assert.deepEqual(agyResumeSpec.args, ['--dangerously-skip-permissions', '--continue']);

  pane.profileSelect.value = 'claude';
  const claudeConfig = await pane._prepareAgentMcpConfig('/ws/proj-1', 'claude');
  const claudeSpec = pane._buildSpawnSpec({mcpConfigPath: claudeConfig});
  assert.equal(claudeSpec.command, '/bin/claude');
  assert.deepEqual(claudeSpec.args, ['--mcp-config', '/ws/proj-1/.agents/claude-mcp.json']);
});

test('preferred CLI profile persists in companion state and restores across reloads', async t => {
  const previousWindow = globalThis.window, previousTauri = globalThis.isTauri;
  t.after(() => { globalThis.window = previousWindow; globalThis.isTauri = previousTauri; });
  let persisted = null;
  globalThis.isTauri = true;
  globalThis.window = {__TAURI_INTERNALS__: {invoke: async (name, args) => {
    if (name === 'v2_write_companion_state') persisted = args.content;
    if (name === 'v2_read_companion_state') return persisted;
  }}};

  const first = new SessionStore();
  first.setPreferredCliProfile('agy');
  await first.companionWrite;
  assert.equal(JSON.parse(persisted).lastCliProfile, 'agy');

  const second = new SessionStore();
  let loadedProfile = null;
  second.addEventListener('companion-state-loaded', e => { loadedProfile = e.detail.lastCliProfile; });
  await second.loadCompanionState();
  assert.equal(second.companionState.lastCliProfile, 'agy');
  assert.equal(loadedProfile, 'agy');
});

test('agentcv-mcp stays silent with zero tools when launched outside an AgentCV bridge session', () => {
  const script = fileURLToPath(new URL('../scripts/agentcv-mcp.mjs', import.meta.url));
  const env = {...process.env};
  delete env.AGENTCV_BRIDGE_URL;
  delete env.AGENTCV_BRIDGE_TOKEN;
  const requests = [
    {jsonrpc: '2.0', id: 1, method: 'server/discover', params: {}},
    {jsonrpc: '2.0', id: 2, method: 'initialize', params: {}},
    {jsonrpc: '2.0', id: 3, method: 'tools/list', params: {}},
    {jsonrpc: '2.0', id: 4, method: 'resources/list', params: {}},
    {jsonrpc: '2.0', id: 5, method: 'prompts/list', params: {}},
  ].map(msg => JSON.stringify(msg)).join('\n') + '\n';
  const res = spawnSync(process.execPath, [script], {env, input: requests, encoding: 'utf8'});
  assert.equal(res.status, 0);
  assert.equal(res.stderr, '');
  const replies = res.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(r => r.id), [1, 2, 3, 4, 5]);
  assert.equal(replies[1].result.instructions, undefined);
  assert.deepEqual(replies[2].result, {tools: []});
  assert.deepEqual(replies[3].result, {resources: []});
  assert.deepEqual(replies[4].result, {prompts: []});
});
