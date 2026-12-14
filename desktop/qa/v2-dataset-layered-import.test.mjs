import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {SessionStore} from '../src/v2/session-store.js';
import {prepareImport} from '../src/v2/dataset-actions.js';
import {mountDatasetControls} from '../src/v2/dataset-controls.js';
import {Workspace} from '../src/workspace.js';
import {resolveEffectiveImageAcquisition, validateHoldoutReadiness} from '../src/acquisition-manifest.js';
import {encodedImageDimensions} from '../src/image.js';

const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
const samplePngBytes = fs.readFileSync(
  fileURLToPath(new URL('../../research/opencv-traditional-10-2026-10-25/assets/box.png', import.meta.url)),
);
const samplePngDataUrl = 'data:image/png;base64,' + samplePngBytes.toString('base64');

async function decodeNodeSample(dataUrl) {
  const dim = encodedImageDimensions(dataUrl) || {width: 64, height: 64};
  return {
    width: dim.width,
    height: dim.height,
    gray: new Uint8Array(dim.width * dim.height),
    rgba: new Uint8ClampedArray(dim.width * dim.height * 4),
    sha256: 'c'.repeat(64),
  };
}

function setupDom(t) {
  const dom = new JSDOM('<main tabindex="0"><div></div></main>');
  const original = {window: globalThis.window, document: globalThis.document, Event: globalThis.Event};
  Object.assign(globalThis, {window: dom.window, document: dom.window.document, Event: dom.window.Event});
  t.after(() => {
    Object.assign(globalThis, original);
    dom.window.close();
  });
  const root = document.querySelector('main');
  return {dom, root, stage: {root, canvasWrap: root.firstElementChild}};
}

function setInput(el, value) {
  el.value = value;
  el.dispatchEvent(new Event('input', {bubbles: true}));
  el.dispatchEvent(new Event('change', {bubbles: true}));
}

test('draft quick import is zero-blocking, records draftOnly batch + parsed L3 fields, and roundtrips .agentcv serialization', async t => {
  const {stage} = setupDom(t);
  const store = new SessionStore();
  store.dataset.decodeImage = decodeNodeSample;
  const {dialog} = mountDatasetControls(store, stage);

  const scan = {
    directory: '/lab/exp-quick',
    files: [
      {path: '/lab/exp-quick/WP07__coax_exp1500.png', relative: 'WP07__coax_exp1500.png', group: 'exp-quick'},
      {path: '/lab/exp-quick/WP07__ring30_exp2500.png', relative: 'WP07__ring30_exp2500.png', group: 'exp-quick'},
    ],
  };
  const plan = prepareImport(store.project, scan);
  const previewPromise = store.dataset.preview(plan);

  // Verify summary strip highlights the same-workpiece multi-condition group
  assert.match(dialog.querySelector('.v2-imp-summary').textContent, /同工件多条件组：1 组/);
  assert.match(dialog.querySelector('.v2-imp-summary').textContent, /不阻断导入/);

  // Click one-click Draft Quick Import without filling any form fields
  dialog.querySelector('[data-action="draft-import"]').click();
  const previewResult = await previewPromise;
  assert.equal(previewResult.acquisition.draftOnly, true);
  assert.equal(previewResult.acquisition.defaultSplit, 'dev');

  const files = plan.files.map(f => ({
    name: f.relative,
    sourcePath: f.path,
    dataUrl: samplePngDataUrl,
  }));
  const count = await store.dataset.commit(store.project, plan, files, previewResult);
  assert.equal(count, 2);

  const p = store.project;
  assert.equal(p.data.importBatches.length, 1);
  assert.equal(p.data.importBatches[0].draftOnly, true);
  assert.equal(p.data.importBatches[0].defaultSplit, 'dev');
  assert.equal(p.data.acquisitionProfiles.length, 0);

  const [img1, img2] = p.data.images;
  assert.equal(img1.acquisition.workpieceInstanceId, 'WP07');
  assert.equal(img2.acquisition.workpieceInstanceId, 'WP07');
  assert.equal(img1.acquisition.exposureUs, 1500);
  assert.equal(img2.acquisition.exposureUs, 2500);
  assert.equal(img1.acquisition.activeLights[0].type, 'coaxial');
  assert.equal(img2.acquisition.activeLights[0].type, 'ring');
  assert.equal(img1.acquisition.metadataComplete, false);

  // Roundtrip through .agentcv JSON serialization
  const reloaded = new Workspace();
  await reloaded.load(JSON.parse(p.serialize()), async () => ({
    width: img1.width,
    height: img1.height,
    gray: new Uint8Array(img1.width * img1.height),
    rgba: new Uint8ClampedArray(img1.width * img1.height * 4),
    sha256: 'a'.repeat(64),
    contentSha256: img1.contentSha256,
  }));
  assert.equal(reloaded.data.importBatches.length, 1);
  assert.equal(reloaded.data.importBatches[0].draftOnly, true);
  assert.equal(reloaded.data.images[0].acquisition.workpieceInstanceId, 'WP07');
  assert.equal(reloaded.data.images[1].acquisition.exposureUs, 2500);
});

test('layered tag review dialog supports dynamic carrier fields, hardware catalog upsert, multi-light addition, L1 profile save & reuse', async t => {
  const {stage} = setupDom(t);
  const store = new SessionStore();
  store.dataset.decodeImage = decodeNodeSample;
  const {dialog} = mountDatasetControls(store, stage);

  const scan = {
    directory: '/captures',
    files: [
      {path: '/captures/立讯/SMT车间/贴片机02_VM200/cam-top/SKU-L200_LOT2612/NG/001.png', relative: '立讯/SMT车间/贴片机02_VM200/cam-top/SKU-L200_LOT2612/NG/001.png', group: 'NG'},
      {path: '/captures/立讯/SMT车间/贴片机02_VM200/cam-top/SKU-L200_LOT2612/OK/002.png', relative: '立讯/SMT车间/贴片机02_VM200/cam-top/SKU-L200_LOT2612/OK/002.png', group: 'OK'},
    ],
  };
  const plan = prepareImport(store.project, scan);
  const previewPromise = store.dataset.preview(plan);

  // Embedded module carrier should be auto-selected; only embedded panel visible
  assert.equal(dialog.querySelector('[data-carrier-panel="embedded_module"]').hidden, false);
  assert.equal(dialog.querySelector('[data-carrier-panel="standalone_machine"]').hidden, true);
  assert.equal(dialog.querySelector('[data-carrier-panel="lab_bench"]').hidden, true);

  // Carrier tab switching dynamically toggles visible panels
  dialog.querySelector('[data-delivery-form="lab_bench"]').click();
  assert.equal(dialog.querySelector('[data-carrier-panel="lab_bench"]').hidden, false);
  assert.equal(dialog.querySelector('[data-carrier-panel="embedded_module"]').hidden, true);
  dialog.querySelector('[data-delivery-form="embedded_module"]').click();
  assert.equal(dialog.querySelector('[data-carrier-panel="embedded_module"]').hidden, false);

  // Default 1 light row expanded; click + 添加光源 to configure 2 lights
  assert.equal(dialog.querySelectorAll('.v2-imp-light-row').length, 1);
  dialog.querySelector('[data-action="add-light"]').click();
  assert.equal(dialog.querySelectorAll('.v2-imp-light-row').length, 2);

  // Enable directory classification
  const classifyCheck = dialog.querySelector('[data-field="classifyByDir"]');
  classifyCheck.checked = true;
  classifyCheck.dispatchEvent(new Event('change', {bubbles: true}));

  // Enable saving L1 profile
  const saveProfileCheck = dialog.querySelector('[data-field="saveProfile"]');
  saveProfileCheck.checked = true;
  saveProfileCheck.dispatchEvent(new Event('change', {bubbles: true}));
  setInput(dialog.querySelector('[data-field="profileName"]'), '立讯SMT-贴片机02-VM200');
  setInput(dialog.querySelector('[data-field="defaultSplit"]'), 'holdout_acceptance');

  // Fill camera asset & optics
  setInput(dialog.querySelector('[data-field="cameraModel"]'), 'MV-CS050-10GM');
  setInput(dialog.querySelector('[data-field="lensModel"]'), 'MVL-MF2528M-8MP');
  setInput(dialog.querySelector('[data-field="exposureUs"]'), '1800');
  setInput(dialog.querySelector('[data-field="gainDb"]'), '1.5');
  setInput(dialog.querySelector('[data-field="umPerPx"]'), '15');

  // Fill 2 lights (coaxial + ring)
  const [row1, row2] = dialog.querySelectorAll('.v2-imp-light-row');
  setInput(row1.querySelector('[data-light-field="model"]'), 'OPT-CO50-W');
  setInput(row1.querySelector('[data-light-field="type"]'), 'coaxial');
  setInput(row1.querySelector('[data-light-field="colorOrNm"]'), 'white');
  setInput(row1.querySelector('[data-light-field="angleDeg"]'), '90');
  setInput(row1.querySelector('[data-light-field="intensity"]'), '180');
  row1.querySelector('[data-light-field="polarizer"]').checked = true;
  row1.querySelector('[data-light-field="polarizer"]').dispatchEvent(new Event('change', {bubbles: true}));

  setInput(row2.querySelector('[data-light-field="model"]'), 'OPT-RI7030-W');
  setInput(row2.querySelector('[data-light-field="type"]'), 'ring');
  setInput(row2.querySelector('[data-light-field="angleDeg"]'), '30');
  setInput(row2.querySelector('[data-light-field="intensity"]'), '60');

  // Live readiness hint should now report metadata ready
  assert.match(dialog.querySelector('.v2-imp-summary').textContent, /关键字段已齐备/);

  // Confirm import
  dialog.querySelector('[data-action="confirm-import"]').click();
  const previewResult = await previewPromise;

  const files = plan.files.map(f => ({
    name: f.relative.split('/').pop(),
    sourcePath: f.path,
    dataUrl: samplePngDataUrl,
  }));
  const addedCount = await store.dataset.commit(store.project, plan, files, previewResult);
  assert.equal(addedCount, 2);

  const p = store.project;
  // Verify HardwareCatalog upserted 1 camera + 2 lights
  assert.equal(p.data.hardwareCatalog.cameras.length, 1);
  assert.equal(p.data.hardwareCatalog.cameras[0].model, 'MV-CS050-10GM');
  assert.equal(p.data.hardwareCatalog.lights.length, 2);
  assert.deepEqual(p.data.hardwareCatalog.lights.map(l => l.type), ['coaxial', 'ring']);

  // Verify L1 Profile saved
  assert.equal(p.data.acquisitionProfiles.length, 1);
  const prof = p.data.acquisitionProfiles[0];
  assert.equal(prof.name, '立讯SMT-贴片机02-VM200');
  assert.equal(prof.deliveryForm, 'embedded_module');
  assert.equal(prof.visionModule.moduleModel, 'VM200');
  assert.equal(prof.cameras[0].cameraId, 'cam-top');
  assert.equal(prof.cameras[0].lights.length, 2);

  // Verify L2 ImportBatch saved
  assert.equal(p.data.importBatches.length, 1);
  assert.equal(p.data.importBatches[0].profileId, prof.id);
  assert.equal(p.data.importBatches[0].defaultSplit, 'holdout_acceptance');
  assert.equal(p.data.importBatches[0].draftOnly, false);

  // Verify L3 per-image acquisition + labels + holdout readiness
  const [im1, im2] = p.data.images;
  assert.equal(im1.expected.datasetLabel, 'NG');
  assert.equal(im2.expected.datasetLabel, 'OK');
  assert.equal(im1.acquisition.schemaVersion, 2);
  assert.equal(im1.acquisition.profileId, prof.id);
  assert.equal(im1.acquisition.batchId, p.data.importBatches[0].id);
  assert.equal(im1.acquisition.exposureUs, 1800);
  assert.equal(im1.acquisition.gainDb, 1.5);
  assert.equal(im1.acquisition.activeLights.length, 2);
  assert.equal(im1.acquisition.labelStatus, 'human_confirmed');
  assert.equal(im1.acquisition.metadataComplete, true);

  const eff = resolveEffectiveImageAcquisition(p, im1.id);
  assert.equal(eff.camera.cameraModel, 'MV-CS050-10GM');
  assert.equal(eff.visionModule.moduleModel, 'VM200');
  assert.equal(validateHoldoutReadiness(p, im1.id).ready, true);

  // Second import from same embedded machine auto-matches saved L1 profile
  const scan2 = {
    directory: '/captures',
    files: [
      {path: '/captures/立讯/SMT车间/贴片机02_VM200/cam-top/SKU-L200_LOT2613/NG/003.png', relative: '立讯/SMT车间/贴片机02_VM200/cam-top/SKU-L200_LOT2613/NG/003.png', group: 'NG'},
    ],
  };
  const plan2 = prepareImport(p, scan2);
  const previewPromise2 = store.dataset.preview(plan2);
  assert.equal(dialog.querySelector('[data-field="profileId"]').value, prof.id);
  assert.equal(dialog.querySelector('[data-field="cameraModel"]').value, 'MV-CS050-10GM');
  assert.equal(dialog.querySelectorAll('.v2-imp-light-row').length, 2);
  dialog.querySelector('[data-action="cancel-import"]').click();
  assert.equal(await previewPromise2, null);

  // Full .agentcv serialization roundtrip preserves all 4 layers
  const reloaded = new Workspace();
  await reloaded.load(JSON.parse(p.serialize()), async () => ({
    width: im1.width,
    height: im1.height,
    gray: new Uint8Array(im1.width * im1.height),
    rgba: new Uint8ClampedArray(im1.width * im1.height * 4),
    sha256: 'b'.repeat(64),
    contentSha256: im1.contentSha256,
  }));
  assert.equal(reloaded.data.hardwareCatalog.cameras.length, 1);
  assert.equal(reloaded.data.hardwareCatalog.lights.length, 2);
  assert.equal(reloaded.data.acquisitionProfiles.length, 1);
  assert.equal(reloaded.data.importBatches.length, 1);
  assert.equal(reloaded.resolveImageAcquisition(im1.id).activeLights.length, 2);
  assert.equal(reloaded.validateImageHoldoutReadiness(im1.id).ready, true);
});

test('lab multi-light Habit B import auto-populates parsed lights and preserves root-name classification toggle', async t => {
  const {stage} = setupDom(t);
  const store = new SessionStore();
  store.dataset.decodeImage = decodeNodeSample;
  const {dialog} = mountDatasetControls(store, stage);

  const scan = {
    directory: '/lab/光学实验室/bench-1/exp-20261213',
    files: [
      {path: '/lab/光学实验室/bench-1/exp-20261213/coax180+ring60_30deg_g3_exp2500us_pol/007.png', relative: 'coax180+ring60_30deg_g3_exp2500us_pol/007.png', group: 'coax180+ring60_30deg_g3_exp2500us_pol'},
      {path: '/lab/光学实验室/bench-1/exp-20261213/bar120_exp1500/007.png', relative: 'bar120_exp1500/007.png', group: 'bar120_exp1500'},
    ],
  };
  const plan = prepareImport(store.project, scan);
  const previewPromise = store.dataset.preview(plan);

  // Auto-selected lab_bench carrier, 2 lights auto-expanded from coax180+ring60, 1 multi-condition group
  assert.equal(dialog.querySelector('[data-carrier-panel="lab_bench"]').hidden, false);
  assert.equal(dialog.querySelector('[data-field="labId"]').value, '光学实验室');
  assert.equal(dialog.querySelector('[data-field="benchId"]').value, 'bench-1');
  assert.equal(dialog.querySelector('[data-field="experimentId"]').value, 'exp-20261213');
  assert.equal(dialog.querySelectorAll('.v2-imp-light-row').length, 2);
  assert.match(dialog.querySelector('.v2-imp-summary').textContent, /同工件多条件组：1 组/);

  // Existing root-name classification shortcut still works
  const useRootBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent.includes('统一用「exp-20261213」分类'));
  assert.ok(useRootBtn);
  useRootBtn.click();

  dialog.querySelector('[data-action="confirm-import"]').click();
  const previewResult = await previewPromise;
  const files = plan.files.map(f => ({name: '007.png', sourcePath: f.path, dataUrl: samplePngDataUrl}));
  await store.dataset.commit(store.project, plan, files, previewResult);

  const [imgA, imgB] = store.project.data.images;
  assert.equal(imgA.expected.datasetLabel, 'exp-20261213');
  assert.equal(imgB.expected.datasetLabel, 'exp-20261213');
  assert.equal(imgA.acquisition.workpieceInstanceId, '007');
  assert.equal(imgB.acquisition.workpieceInstanceId, '007');
  assert.equal(imgA.acquisition.exposureUs, 2500);
  assert.equal(imgA.acquisition.gainDb, 3);
  assert.equal(imgA.acquisition.activeLights.length, 2);
  assert.equal(imgB.acquisition.exposureUs, 1500);
  assert.equal(imgB.acquisition.activeLights[0].type, 'bar');
  assert.equal(imgB.acquisition.activeLights[0].intensity, 120);
});
