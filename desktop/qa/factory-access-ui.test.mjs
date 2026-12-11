import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {FactoryRuntimeHmi} from '../src/factory/runtime-hmi.js';
import {compileFactoryBundle} from '../src/factory/bundle-contract.js';
import {nativeFactoryBridge} from '../src/factory/native-bridge.js';

function hmiFixture(t) {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<main></main>');
  const previous = globalThis.document;
  globalThis.document = window.document;
  window.HTMLCanvasElement.prototype.getContext = () => null;
  const bundle = compileFactoryBundle({name: 'Access QA', activeId: 'a', images: [{id: 'a', width: 100, height: 100}],
    purposeScheme: {operatorGraph: {nodes: [{id: 'edge'}], edges: []}},
    algorithmRuns: [{runId: 'run', imageId: 'a', schemeNodeId: 'edge', status: 'SUCCEEDED',
      result: {checkDefs: [{id: 'width', nodeId: 'edge', unit: 'px'}], valuesByCheck: {width: [{instanceId: 'part', value: 17, overlayId: 'line', status: 'MEASURED'}]}},
      structuredLayers: [{imageId: 'a', objects: [{id: 'line', geometry: {from: {x: 2, y: 3}, to: {x: 19, y: 3}}}]}]}]});
  const hmi = new FactoryRuntimeHmi(document.querySelector('main'), {bundle});
  t.after(() => { hmi.destroy(); window.close(); globalThis.document = previous; });
  return hmi;
}

test('preview exposes personnel entry, accepts usernames, and cannot fake authentication or publish', async t => {
  const hmi = hmiFixture(t);
  document.querySelector('[data-tab=settings]').click();
  assert.match(hmi.paneSettings.textContent, /人员与权限/);
  assert.match(hmi.paneSettings.textContent, /未连接原生账号服务/);
  hmi._openAuthModal();
  const dialog = document.querySelector('.fh-modal-backdrop');
  assert.equal(dialog.querySelector('select'), null);
  assert.doesNotMatch(dialog.textContent, /2026|8888/);
  dialog.querySelector('input').value = 'personal-name';
  dialog.querySelector('input[type=password]').value = 'synthetic-test';
  await [...dialog.querySelectorAll('button')].find(b => b.textContent === '登录认证').onclick();
  assert.equal(hmi.authSession.username, 'operator');
  assert.equal(await hmi._commitDraftConfig(), false);
});

test('submission sends a bound snapshot while production stays unchanged; refresh applies only current recipe release', async t => {
  const hmi = hmiFixture(t);
  hmi.nativeAvailable = true;
  const recipeId = hmi.bundle.manifest.bundleId;
  const status = {machineState: 'READY', auth: {username: 'process-person', displayName: 'Process', roles: ['engineer'], permissions: ['recipe.edit', 'recipe.submit']}, recipes: {recipes: {}, changes: []}};
  hmi._applyNativeStatus(status);
  const production = structuredClone(hmi.committedConfig);
  hmi.draftConfig.tolerances.width = {specEnabled: true, lsl: 0, usl: 30};
  const snapshot = structuredClone(hmi.draftConfig);
  let sent;
  const original = nativeFactoryBridge.submitChange;
  t.after(() => { nativeFactoryBridge.submitChange = original; });
  // UI integration uses an explicit IPC stub; Rust tests exercise the actual authorization and validator.
  nativeFactoryBridge.submitChange = async payload => { sent = payload; status.recipes.changes.push({recipeId, status: 'pending', snapshot: structuredClone(payload.snapshot)}); };
  hmi._syncNativeStatus = async () => hmi._applyNativeStatus(status);
  assert.equal(await hmi._commitDraftConfig(), true);
  assert.equal(sent.recipeId, recipeId);
  assert.deepEqual(sent.snapshot, snapshot);
  assert.deepEqual(sent.bundle, hmi.bundle);
  assert.deepEqual(hmi.committedConfig, production);
  hmi.draftConfig.tolerances.width.usl = 99;
  assert.equal(sent.snapshot.tolerances.width.usl, 30);
  hmi._applyNativeStatus({...status, recipes: {...status.recipes, recipes: {'foreign-recipe': {revision: 1, snapshot}}}});
  assert.deepEqual(hmi.committedConfig, production);
  hmi._applyNativeStatus({...status, recipes: {...status.recipes, recipes: {[recipeId]: {revision: 1, snapshot}}}});
  assert.deepEqual(hmi.committedConfig, snapshot);
  hmi.authSession.permissions = [];
  assert.equal(await hmi._commitDraftConfig(), false);
});

test('5s polling skips redundant DOM rebuilds and preserves in-progress reviewer textarea input', async t => {
  const hmi = hmiFixture(t);
  hmi.nativeAvailable = true;
  const recipeId = hmi.bundle.manifest.bundleId;
  const status = {
    machineState: 'READY',
    auth: {username: 'qa-lead', displayName: '质量主管', roles: ['quality'], permissions: ['recipe.review']},
    access: {
      needsBootstrap: false,
      roles: [{id: 'quality', label: '质量', permissions: ['recipe.review']}],
      permissions: [{id: 'recipe.review', label: '审核'}],
    },
    recipes: {
      recipes: {},
      changes: [{
        id: 'CHG-1',
        recipeId,
        baselineRevision: 0,
        submitter: 'proc-eng',
        submittedAt: '2026-12-10T00:00:00Z',
        status: 'pending',
        changedFields: [{name: 'width.usl', oldValue: '20', newValue: '25'}],
        validation: {passed: true, sampleCount: 3, matrix: {okToOk: 3, okToNg: 0, ngToOk: 0, ngToNg: 0}, hardErrors: [], productionCapability: {supported: true}},
        replaySummary: {total: 3, matrix: {okToOk: 3, okToNg: 0, ngToOk: 0}, summary: '无漏检'},
      }],
    },
  };
  const originalGetStatus = nativeFactoryBridge.getStatus;
  t.after(() => { nativeFactoryBridge.getStatus = originalGetStatus; });
  nativeFactoryBridge.getStatus = async () => structuredClone(status);

  await hmi._syncNativeStatus();
  document.querySelector('[data-tab=settings]').click();
  // Structured summary rendered, raw JSON collapsed inside <details>
  assert.match(hmi.paneSettings.textContent, /通过 \(可正式放行\)/);
  const rawDetails = hmi.paneSettings.querySelector('details.fh-approval-json');
  assert.ok(rawDetails && rawDetails.open === false);
  const textarea = hmi.paneSettings.querySelector('textarea');
  assert.ok(textarea);
  textarea.value = '正在编写审批意见';
  textarea.focus();

  let renderCount = 0;
  const origRender = hmi.render.bind(hmi);
  hmi.render = (...args) => { renderCount += 1; return origRender(...args); };

  // Unchanged background poll MUST NOT rerender or wipe textarea
  await hmi._syncNativeStatus({fromPoll: true});
  assert.equal(renderCount, 0);
  assert.equal(hmi.paneSettings.querySelector('textarea'), textarea);
  assert.equal(textarea.value, '正在编写审批意见');
});

test('Studio previewMode allows local draft tuning while still blocking unauthorized submission', async t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<main></main>');
  const previous = globalThis.document;
  globalThis.document = window.document;
  window.HTMLCanvasElement.prototype.getContext = () => null;
  const bundle = compileFactoryBundle({name: 'Preview QA', activeId: 'a', images: [{id: 'a', width: 100, height: 100}],
    purposeScheme: {operatorGraph: {nodes: [{id: 'edge'}], edges: []}},
    algorithmRuns: [{runId: 'run', imageId: 'a', schemeNodeId: 'edge', status: 'SUCCEEDED',
      result: {checkDefs: [{id: 'width', nodeId: 'edge', unit: 'px'}], valuesByCheck: {width: [{instanceId: 'part', value: 17, overlayId: 'line', status: 'MEASURED'}]}},
      structuredLayers: [{imageId: 'a', objects: [{id: 'line', geometry: {from: {x: 2, y: 3}, to: {x: 19, y: 3}}}]}]}]});
  const hmi = new FactoryRuntimeHmi(document.querySelector('main'), {bundle, previewMode: true});
  t.after(() => { hmi.destroy(); window.close(); globalThis.document = previous; });

  hmi.nativeAvailable = true;
  hmi._applyNativeStatus({machineState: 'READY', auth: {username: 'operator', displayName: '操作员', roles: ['operator'], permissions: ['production.operate']}});
  assert.equal(hmi._can('recipe.edit'), true);
  assert.equal(hmi._can('recipe.submit'), false);
  assert.equal(await hmi._commitDraftConfig(), false);
});

test('first-time admin GUI bootstrap creates admin and People Manager keeps fields before role grid', async t => {
  const hmi = hmiFixture(t);
  hmi.nativeAvailable = true;
  const roles = [
    {id: 'operator', label: '操作员', permissions: ['production.operate']},
    {id: 'admin', label: '设备管理员', permissions: ['accounts.manage', 'station.manage']},
  ];
  const permissions = [
    {id: 'production.operate', label: '生产操作'},
    {id: 'accounts.manage', label: '人员管理'},
    {id: 'station.manage', label: '工位管理'},
  ];
  hmi._applyNativeStatus({
    machineState: 'READY',
    auth: {username: 'operator', displayName: '操作员', roles: ['operator'], permissions: ['production.operate']},
    access: {needsBootstrap: true, roles, permissions},
    recipes: {recipes: {}, changes: []},
  });
  document.querySelector('[data-tab=settings]').click();
  const bootBtn = [...hmi.paneSettings.querySelectorAll('button')].find(b => b.textContent.includes('首次初始化设备管理员'));
  assert.ok(bootBtn);

  let calledWith = null;
  const origInit = nativeFactoryBridge.initializeAdmin;
  const origPeople = nativeFactoryBridge.people;
  t.after(() => {
    nativeFactoryBridge.initializeAdmin = origInit;
    nativeFactoryBridge.people = origPeople;
  });
  nativeFactoryBridge.initializeAdmin = async (u, d, p) => {
    calledWith = {u, d, p};
    return {
      machineState: 'READY',
      auth: {username: u, displayName: d, roles: ['admin'], permissions: ['accounts.manage', 'station.manage']},
      access: {needsBootstrap: false, roles, permissions},
      recipes: {recipes: {}, changes: []},
    };
  };
  nativeFactoryBridge.people = async () => [{username: 'admin_1', displayName: '张工', enabled: true, roles: ['admin']}];

  bootBtn.click();
  const modal = document.querySelector('.fh-modal-backdrop');
  const inputs = [...modal.querySelectorAll('input')];
  inputs[0].value = 'admin_1';
  inputs[1].value = '张工';
  inputs[2].value = 'secret-88';
  inputs[3].value = 'secret-88';
  await [...modal.querySelectorAll('button')].find(b => b.textContent.includes('创建管理员并登录')).onclick();
  assert.deepEqual(calledWith, {u: 'admin_1', d: '张工', p: 'secret-88'});
  assert.equal(hmi.authSession.username, 'admin_1');
  assert.equal(hmi.paneSettings.querySelector('.fh-bootstrap-banner'), null);

  await hmi._openPeopleManager();
  const pmCard = document.querySelector('.fh-modal-backdrop .fh-modal-card');
  const children = [...pmCard.children];
  const selectIdx = children.findIndex(n => n.tagName === 'SELECT');
  const roleGridIdx = children.findIndex(n => n.classList.contains('fh-role-grid'));
  const passIdx = children.findIndex(n => n.tagName === 'INPUT' && n.type === 'password');
  assert.ok(selectIdx >= 0 && roleGridIdx > selectIdx && passIdx > roleGridIdx);
});
