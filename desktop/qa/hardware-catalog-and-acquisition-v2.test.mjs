import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {
  HARDWARE_CATALOG_SCHEMA,
  LIGHT_TYPES,
  DELIVERY_FORMS,
  CAPTURE_MODES,
  LABEL_STATUSES,
  DATASET_SPLITS,
  createEmptyHardwareCatalog,
  normalizeHardwareCatalog,
  upsertCameraAsset,
  upsertLightAsset,
  findCameraAsset,
  findLightAsset,
} from '../src/hardware-catalog.js';
import {
  ACQUISITION_MANIFEST_SCHEMA,
  ACQUISITION_MANIFEST_SCHEMA_V2,
  normalizeImageAcquisition,
  validateAcquisitionManifest,
  normalizeAcquisitionProfile,
  normalizeImportBatch,
  resolveEffectiveImageAcquisition,
  validateHoldoutReadiness,
  imageEvidenceDomain,
} from '../src/acquisition-manifest.js';
import {Workspace} from '../src/workspace.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6pUAAAAASUVORK5CYII=',
  'base64',
);
const TINY_PNG_DATA_URL = 'data:image/png;base64,' + TINY_PNG_BYTES.toString('base64');
const TINY_PNG_SHA = createHash('sha256').update(TINY_PNG_BYTES).digest('hex');

async function decodeTiny() {
  return {
    width: 1,
    height: 1,
    gray: new Uint8Array([255]),
    rgba: new Uint8ClampedArray([255, 255, 255, 255]),
    sha256: 'e'.repeat(64),
    contentSha256: TINY_PNG_SHA,
  };
}

test('hardware catalog CRUD, normalization, immutability, and shared enum exports', async () => {
  assert.deepEqual([...LIGHT_TYPES], ['ring', 'coaxial', 'bar', 'dome', 'backlight', 'line', 'spot', 'other']);
  assert.deepEqual([...DELIVERY_FORMS], ['standalone_machine', 'embedded_module', 'lab_bench']);
  assert.deepEqual([...CAPTURE_MODES], ['factory_prod', 'factory_pilot', 'lab_bench', 'sim']);
  assert.deepEqual([...LABEL_STATUSES], ['unlabeled', 'draft_inferred', 'human_confirmed', 'needs_review']);
  assert.deepEqual([...DATASET_SPLITS], ['dev', 'holdout_acceptance', 'field_feedback']);

  const empty = createEmptyHardwareCatalog();
  assert.deepEqual(empty, {schema: HARDWARE_CATALOG_SCHEMA, cameras: [], lights: []});
  assert.deepEqual(normalizeHardwareCatalog(undefined), empty);
  assert.deepEqual(normalizeHardwareCatalog(null), empty);

  const contract = JSON.parse(await fs.readFile(path.join(repoRoot, 'docs/contracts/hardware-catalog-v1.json'), 'utf8'));
  assert.equal(contract.schema, 'agentcv-hardware-catalog-contract-1');
  const fromContract = normalizeHardwareCatalog(contract.example);
  assert.equal(fromContract.cameras.length, 1);
  assert.equal(fromContract.lights.length, 2);

  // Pure upsert without mutating input catalog
  const c1 = upsertCameraAsset(empty, {
    id: 'cam-hik-5m',
    name: '海康 5MP 顶视',
    vendor: 'Hikrobot',
    model: 'MV-CS050-10GM',
    sensor: {resolution: '2448x2048', pixelPitchUm: 3.45, colorMode: 'mono'},
    defaultLens: {model: 'MVL-MF2528M-8MP', focalLengthMm: 25},
    workingDistanceMm: 220,
    calibration: {umPerPx: 15, status: 'VALID'},
  });
  assert.equal(empty.cameras.length, 0);
  assert.equal(c1.cameras.length, 1);

  // Update existing camera in-place while preserving untouched nested specs
  const c2 = upsertCameraAsset(c1, {
    id: 'cam-hik-5m',
    notes: '已完成标定复核',
    calibration: {umPerPx: 14.8},
  });
  assert.equal(c2.cameras.length, 1);
  assert.equal(c2.cameras[0].calibration.umPerPx, 14.8);
  assert.equal(c2.cameras[0].calibration.status, 'VALID');
  assert.equal(c2.cameras[0].notes, '已完成标定复核');

  const c3 = upsertLightAsset(c2, {
    id: 'light-coax',
    name: 'OPT 同轴光',
    vendor: 'OPT',
    model: 'OPT-CO5050-W',
    type: 'coaxial',
    colorOrNm: 'white',
    defaultAngleDeg: 90,
    polarizer: true,
    diffuser: false,
    controllerType: 'OPT-DPA1024',
  });
  assert.equal(c3.lights.length, 1);
  assert.equal(findCameraAsset(c3, 'cam-hik-5m')?.model, 'MV-CS050-10GM');
  assert.equal(findCameraAsset(c3, {model: 'MV-CS050-10GM'})?.id, 'cam-hik-5m');
  assert.equal(findLightAsset(c3, 'light-coax')?.type, 'coaxial');
  assert.equal(findLightAsset(c3, {type: 'coaxial', model: 'OPT-CO5050-W'})?.polarizer, true);
  assert.equal(findLightAsset(c3, 'missing-light'), null);

  // Reject invalid entries and duplicates
  assert.throws(() => normalizeHardwareCatalog({
    schema: HARDWARE_CATALOG_SCHEMA,
    cameras: [{id: 'dup', name: 'A', model: 'M1'}, {id: 'dup', name: 'B', model: 'M2'}],
  }), /重复/);
  assert.throws(() => upsertLightAsset(c3, {id: 'bad', name: 'Bad', model: 'X', type: 'laser'}), /光源类型/);
  assert.throws(() => upsertCameraAsset(c3, {id: 'bad-cam', name: 'Bad', model: 'X', workingDistanceMm: -10}), /正数/);
});

test('acquisition-manifest v1 remains 100% backward compatible including Lid-Pkg project records and Sim-to-Real gates', async () => {
  const v1Contract = JSON.parse(await fs.readFile(path.join(repoRoot, 'docs/contracts/acquisition-manifest-v1.json'), 'utf8'));
  const validatedV1 = validateAcquisitionManifest(v1Contract.lidPkgExample);
  assert.equal(validatedV1.schema, ACQUISITION_MANIFEST_SCHEMA);
  assert.equal(validatedV1.evidenceDomain, 'blender_sim');

  // Verify real Lid-Pkg-分類結果.agentcv v1 records normalize cleanly if present
  const lidPkgManifestPath = path.join(repoRoot, 'Lid-Pkg-分類結果.agentcv/manifest.agentcv.json');
  const lidPkgRaw = JSON.parse(await fs.readFile(lidPkgManifestPath, 'utf8'));
  assert.ok(lidPkgRaw.project.images.length >= 30);
  for (const im of lidPkgRaw.project.images) {
    const norm = normalizeImageAcquisition(im.acquisition);
    assert.equal(norm.evidenceDomain, 'real_capture');
    assert.equal(norm.schemaVersion, undefined);
  }

  // Sim-to-Real hard gates
  assert.throws(() => normalizeImageAcquisition({
    evidenceDomain: 'real_capture',
    captureMode: 'sim',
  }), /blender_sim/);
  assert.throws(() => normalizeImageAcquisition({
    evidenceDomain: 'blender_sim',
    captureMode: 'factory_prod',
  }), /captureMode 必须为 sim/);
  assert.throws(() => normalizeImageAcquisition({
    captureMode: 'lab_bench',
    simulationGroundTruth: {scope: 'SIMULATION_ONLY_NOT_PRODUCTION_ACCEPTANCE'},
  }), /blender_sim/);
});

test('acquisition-manifest v2 supports standalone/embedded/lab, multi-camera/multi-light, fixtureExtension, L1->L2->L3 inheritance and holdout readiness', async () => {
  const v2Contract = JSON.parse(await fs.readFile(path.join(repoRoot, 'docs/contracts/acquisition-manifest-v2.json'), 'utf8'));
  assert.equal(v2Contract.schema, 'agentcv-acquisition-manifest-contract-2');

  const p = new Workspace();
  p.upsertCameraAsset({
    id: 'cam-asset-5m',
    name: '海康 5MP',
    vendor: 'Hikrobot',
    model: 'MV-CS050-10GM',
    sensor: {resolution: '2448x2048', pixelPitchUm: 3.45, colorMode: 'mono'},
    defaultLens: {model: '25mm-Tele', focalLengthMm: 25},
    workingDistanceMm: 210,
    calibration: {umPerPx: 15, status: 'VALID'},
  });
  p.upsertLightAsset({
    id: 'light-asset-coax',
    name: 'OPT 同轴',
    model: 'OPT-CO50-W',
    type: 'coaxial',
    colorOrNm: 'white',
    defaultAngleDeg: 90,
    polarizer: true,
    controllerType: 'OPT-DPA1024',
  });
  p.upsertLightAsset({
    id: 'light-asset-ring',
    name: 'OPT 30度环光',
    model: 'OPT-RI7030-W',
    type: 'ring',
    colorOrNm: 'white',
    defaultAngleDeg: 30,
    diffuser: true,
    controllerType: 'OPT-DPA1024',
  });

  // L1 profile #1: standalone_machine with 2 cameras, 2 lights on cam-top, and reserved fixtureExtension
  const standaloneProfile = p.upsertAcquisitionProfile({
    id: 'prof-standalone',
    name: 'A车间 AOI-03 双相机',
    captureMode: 'factory_prod',
    deliveryForm: 'standalone_machine',
    location: {customer: 'ACME', workshop: 'A车间', line: 'Line2', machineId: 'AOI-03'},
    machineModel: 'ACV-AOI-800',
    cameras: [
      {
        cameraId: 'cam-top',
        role: 'top-inspection',
        cameraAssetId: 'cam-asset-5m',
        defaultExposureUs: 2000,
        defaultGainDb: 0,
        motionMode: 'static',
        lights: [
          {lightId: 'l-coax', lightAssetId: 'light-asset-coax', controllerChannel: 'CH1', defaultIntensity: 180},
          {lightId: 'l-ring', lightAssetId: 'light-asset-ring', controllerChannel: 'CH2', defaultIntensity: 60},
        ],
      },
      {
        cameraId: 'cam-side',
        role: 'side-height',
        cameraAssetId: 'cam-asset-5m',
        workingDistanceMm: 150,
        defaultExposureUs: 3200,
        defaultGainDb: 2,
        motionMode: 'flying_trigger',
        lights: [
          {lightId: 'l-side-bar', model: 'OPT-BAR120', type: 'bar', angleDeg: 45, defaultIntensity: 140},
        ],
      },
    ],
    fixtureExtension: {
      fixtureType: 'rotary_table',
      stationCount: 4,
      stationIndex: 2,
      traySlot: {row: 1, col: 3},
    },
  });
  assert.deepEqual(standaloneProfile.fixtureExtension, {
    fixtureType: 'rotary_table',
    stationCount: 4,
    stationIndex: 2,
    traySlot: {row: 1, col: 3},
  });

  // L1 profile #2: embedded_module
  const embeddedProfile = p.upsertAcquisitionProfile({
    id: 'prof-embedded',
    name: '立讯 贴片机02 嵌入式模组',
    captureMode: 'factory_prod',
    deliveryForm: 'embedded_module',
    location: {customer: '立讯', workshop: 'SMT车间', line: 'L1', machineId: 'Mounter-02'},
    hostMachine: {name: '高速贴片机02', type: 'SMT_MOUNTER', model: 'ASM-SX2', machineId: 'Mounter-02'},
    visionModule: {moduleModel: 'ACV-VM200', moduleSn: 'VM200-2026-0088', mountPosition: 'exit-rail'},
    cameras: [{cameraId: 'cam-1', cameraAssetId: 'cam-asset-5m', defaultExposureUs: 1200}],
  });
  assert.equal(embeddedProfile.visionModule.moduleModel, 'ACV-VM200');

  // L1 profile #3: lab_bench
  const labProfile = p.upsertAcquisitionProfile({
    id: 'prof-lab',
    name: '光学实验室A 2号台',
    captureMode: 'lab_bench',
    deliveryForm: 'lab_bench',
    labRig: {labId: 'Lab-A', benchId: 'Bench-02', fixtureId: 'Jig-Lid-01', moduleModel: 'Proto-V2'},
    cameras: [{
      cameraId: 'cam-1',
      cameraAssetId: 'cam-asset-5m',
      defaultExposureUs: 2500,
      lights: [{lightId: 'l-coax', lightAssetId: 'light-asset-coax', defaultIntensity: 180}],
    }],
  });
  assert.equal(labProfile.labRig.benchId, 'Bench-02');

  // L2 batch referencing standalone profile with batch-level workpiece & exposure override
  const batch = p.recordImportBatch({
    id: 'batch-001',
    profileId: 'prof-standalone',
    captureMode: 'factory_prod',
    deliveryForm: 'standalone_machine',
    workpiece: {productSku: 'LID-200', lotId: 'LOT202612', processStage: 'post-weld'},
    defaultSplit: 'holdout_acceptance',
    draftOnly: false,
    overrides: {exposureUs: 2200},
    pathTemplateUsed: 'factory',
  });
  assert.equal(batch.defaultSplit, 'holdout_acceptance');

  p.data.images = [
    {
      id: 'img-top',
      name: 'WP07_top.png',
      width: 1,
      height: 1,
      objects: [],
      contentSha256: TINY_PNG_SHA,
      dataURL: TINY_PNG_DATA_URL,
      acquisition: normalizeImageAcquisition({
        schemaVersion: 2,
        batchId: 'batch-001',
        cameraId: 'cam-top',
        workpieceInstanceId: 'WP07',
        captureSlot: 'cam-top',
        // L3 overrides only intensity of l-coax -> must inherit model/polarizer/angleDeg from L1 + Catalog!
        activeLights: [{lightId: 'l-coax', intensity: 215}],
        labelStatus: 'human_confirmed',
      }),
    },
    {
      id: 'img-side',
      name: 'WP07_side.png',
      width: 1,
      height: 1,
      objects: [],
      contentSha256: TINY_PNG_SHA,
      dataURL: TINY_PNG_DATA_URL,
      acquisition: normalizeImageAcquisition({
        schemaVersion: 2,
        batchId: 'batch-001',
        cameraId: 'cam-side',
        workpieceInstanceId: 'WP07',
        captureSlot: 'cam-side',
        exposureUs: 3500, // L3 beats L2 (2200) and L1 (3200)
      }),
    },
  ];

  // Verify 4-layer inheritance on img-top: Catalog -> L1 -> L2 -> L3
  const effTop = resolveEffectiveImageAcquisition(p, 'img-top');
  assert.equal(effTop.evidenceDomain, 'field_live');
  assert.equal(effTop.captureMode, 'factory_prod');
  assert.equal(effTop.deliveryForm, 'standalone_machine');
  assert.equal(effTop.location.machineId, 'AOI-03');
  assert.equal(effTop.machineModel, 'ACV-AOI-800');
  assert.equal(effTop.workpiece.productSku, 'LID-200');
  assert.equal(effTop.workpiece.lotId, 'LOT202612');
  assert.equal(effTop.camera.cameraModel, 'MV-CS050-10GM');
  assert.equal(effTop.camera.lensModel, '25mm-Tele');
  assert.equal(effTop.camera.umPerPx, 15);
  assert.equal(effTop.exposureUs, 2200); // inherited from L2 override
  assert.equal(effTop.gainDb, 0); // inherited from L1 cam-top
  assert.equal(effTop.activeLights.length, 1);
  assert.equal(effTop.activeLights[0].intensity, 215); // from L3
  assert.equal(effTop.activeLights[0].model, 'OPT-CO50-W'); // from Catalog via L1
  assert.equal(effTop.activeLights[0].polarizer, true); // from Catalog via L1
  assert.equal(effTop.activeLights[0].controllerChannel, 'CH1'); // from L1
  assert.equal(effTop.fixtureExtension.fixtureType, 'rotary_table');

  // Verify multi-camera resolution on img-side
  const effSide = resolveEffectiveImageAcquisition(p, 'img-side');
  assert.equal(effSide.cameraId, 'cam-side');
  assert.equal(effSide.camera.workingDistanceMm, 150); // L1 cam-side beats catalog 210
  assert.equal(effSide.camera.motionMode, 'flying_trigger');
  assert.equal(effSide.exposureUs, 3500); // L3 beats L2 & L1
  assert.equal(effSide.activeLights[0].type, 'bar'); // inherited from L1 cam-side lights

  // Holdout readiness checks
  assert.equal(validateHoldoutReadiness(p, 'img-top').ready, true);

  // Embedded module missing visionModule -> fails holdout readiness clearly
  const badEmbedded = {
    id: 'img-emb-incomplete',
    name: 'emb.png',
    acquisition: normalizeImageAcquisition({
      schemaVersion: 2,
      captureMode: 'factory_prod',
      deliveryForm: 'embedded_module',
      location: {customer: '立讯', workshop: 'SMT'},
      workpiece: {productSku: 'SKU1', lotId: 'LOT1'},
    }),
  };
  const embCheck = validateHoldoutReadiness(p, badEmbedded);
  assert.equal(embCheck.ready, false);
  assert.ok(embCheck.missingFields.includes('visionModule'));
  assert.ok(embCheck.missingFields.includes('camera'));
  assert.ok(embCheck.missingFields.includes('activeLights'));
  assert.ok(embCheck.missingFields.includes('exposureUs'));

  // Lab image without exposure/lights -> fails; with labProfile -> passes
  const labDraftImg = {
    id: 'img-lab-missing',
    name: 'lab1.png',
    acquisition: normalizeImageAcquisition({
      schemaVersion: 2,
      captureMode: 'lab_bench',
      deliveryForm: 'lab_bench',
      workpiece: {productSku: 'LID-200'},
    }),
  };
  const labCheck = validateHoldoutReadiness(p, labDraftImg);
  assert.equal(labCheck.ready, false);
  assert.ok(labCheck.missingFields.includes('labRig'));
  assert.ok(labCheck.missingFields.includes('workpiece.lotId'));
  assert.ok(labCheck.missingFields.includes('exposureUs'));

  const labCompleteImg = {
    id: 'img-lab-ok',
    name: 'lab2.png',
    acquisition: normalizeImageAcquisition({
      schemaVersion: 2,
      profileId: 'prof-lab',
      workpiece: {productSku: 'LID-200', lotId: 'LOT-LAB-1'},
    }),
  };
  assert.equal(validateHoldoutReadiness(p, labCompleteImg).ready, true);

  // Sim sample always blocked from holdout_acceptance
  const simImg = {
    id: 'img-sim',
    name: 'sim.png',
    acquisition: normalizeImageAcquisition({
      schemaVersion: 2,
      captureMode: 'sim',
      deliveryForm: 'lab_bench',
      labRig: {labId: 'SimLab'},
      workpiece: {productSku: 'LID-200', lotId: 'SIM-01'},
      exposureUs: 1000,
      activeLights: [{type: 'ring', intensity: 100}],
      acquisitionContext: {camera: 'sim-cam'},
    }),
  };
  assert.equal(imageEvidenceDomain(simImg), 'blender_sim');
  const simCheck = validateHoldoutReadiness(p, simImg);
  assert.equal(simCheck.ready, false);
  assert.ok(simCheck.missing.some(m => m.code === 'SIMULATION_NOT_ALLOWED_IN_HOLDOUT'));

  // v2 manifest import + Workspace serialize/load roundtrip lossless preservation
  const manifestV2 = validateAcquisitionManifest({
    schema: ACQUISITION_MANIFEST_SCHEMA_V2,
    manifestId: 'manifest-v2-demo',
    evidenceDomain: 'field_live',
    items: [
      {
        imageId: 'img-top',
        fileName: 'WP07_top.png',
        sha256: TINY_PNG_SHA,
        profileId: 'prof-standalone',
        batchId: 'batch-001',
        captureMode: 'factory_prod',
        deliveryForm: 'standalone_machine',
        cameraId: 'cam-top',
        workpieceInstanceId: 'WP07',
        activeLights: [{lightId: 'l-coax', intensity: 215}],
        fixtureExtension: {traySlot: {row: 1, col: 3}},
      },
    ],
  });
  assert.equal(manifestV2.schema, ACQUISITION_MANIFEST_SCHEMA_V2);
  p.importAcquisitionManifest(manifestV2);

  const reloaded = new Workspace();
  await reloaded.load(JSON.parse(p.serialize()), decodeTiny);
  assert.equal(reloaded.data.hardwareCatalog.cameras.length, 1);
  assert.equal(reloaded.data.hardwareCatalog.lights.length, 2);
  assert.equal(reloaded.data.acquisitionProfiles.length, 3);
  assert.equal(reloaded.data.importBatches.length, 1);
  assert.deepEqual(reloaded.data.acquisitionProfiles[0].fixtureExtension, standaloneProfile.fixtureExtension);
  assert.equal(reloaded.resolveImageAcquisition('img-top').activeLights[0].intensity, 215);
  assert.equal(reloaded.resolveImageAcquisition('img-top').workpieceInstanceId, 'WP07');
});

test('project-acceptance blocks same workpieceInstanceId from crossing development and acceptance (multi-camera & multi-lighting)', () => {
  const p = new Workspace();
  p.data.purposeScheme = {
    id: 'scheme-1',
    execution: {unit: 'workpiece', inputSlots: [{id: 'image', required: true}], referenceInputs: {}},
    classificationSpec: {
      id: 'cls-1',
      categories: [
        {id: 'ok', label: '正常', quality: 'good'},
        {id: 'ng', label: '不良', quality: 'bad'},
      ],
    },
  };
  p.data.images = [
    {
      id: 'wp07-coax',
      name: 'WP07__coax_exp1500.png',
      width: 32,
      height: 32,
      contentSha256: '1'.repeat(64),
      acquisition: normalizeImageAcquisition({
        schemaVersion: 2,
        captureMode: 'lab_bench',
        cameraId: 'cam-1',
        workpieceInstanceId: 'WP07',
        captureSlot: 'coax_exp1500',
      }),
      expected: {categoryIds: ['ng'], provenance: {type: 'human', status: 'confirmed', ref: 'qa-1'}},
    },
    {
      id: 'wp07-ring',
      name: 'WP07__ring30_exp2500.png',
      width: 32,
      height: 32,
      contentSha256: '2'.repeat(64),
      acquisition: normalizeImageAcquisition({
        schemaVersion: 2,
        captureMode: 'lab_bench',
        cameraId: 'cam-1',
        workpieceInstanceId: 'WP07',
        captureSlot: 'ring30_exp2500',
      }),
      expected: {categoryIds: ['ng'], provenance: {type: 'human', status: 'confirmed', ref: 'qa-2'}},
    },
    {
      id: 'wp08-top',
      name: 'WP08_top.png',
      width: 32,
      height: 32,
      contentSha256: '3'.repeat(64),
      acquisition: normalizeImageAcquisition({
        schemaVersion: 2,
        captureMode: 'factory_prod',
        cameraId: 'cam-top',
        workpieceInstanceId: 'WP08',
        captureSlot: 'cam-top',
      }),
      expected: {categoryIds: ['ok'], provenance: {type: 'human', status: 'confirmed', ref: 'qa-3'}},
    },
    {
      id: 'wp08-side',
      name: 'WP08_side.png',
      width: 32,
      height: 32,
      contentSha256: '4'.repeat(64),
      acquisition: normalizeImageAcquisition({
        schemaVersion: 2,
        captureMode: 'factory_prod',
        cameraId: 'cam-side',
        workpieceInstanceId: 'WP08',
        captureSlot: 'cam-side',
      }),
      expected: {categoryIds: ['ok'], provenance: {type: 'human', status: 'confirmed', ref: 'qa-4'}},
    },
  ];

  // Multi-lighting same workpiece WP07: placing one in development blocks the other in acceptance
  p.assignAcceptanceSample('wp07-coax', {partition: 'development'});
  assert.throws(
    () => p.assignAcceptanceSample('wp07-ring', {partition: 'acceptance'}),
    /不能跨/,
  );

  // Batch assignment also atomically rejects splitting WP08 across dev and acceptance
  assert.throws(
    () => p.assignAcceptanceSamples([
      {imageId: 'wp08-top', partition: 'development'},
      {imageId: 'wp08-side', partition: 'acceptance'},
    ]),
    /不能跨/,
  );

  // Keeping WP07 wholly in development and WP08 wholly in acceptance succeeds
  p.assignAcceptanceSample('wp07-ring', {partition: 'development'});
  p.assignAcceptanceSamples([
    {imageId: 'wp08-top', partition: 'acceptance'},
    {imageId: 'wp08-side', partition: 'acceptance'},
  ]);

  // Freezing development baseline retains WP07 workpieceInstanceId isolation even if wp07-ring is unassigned
  const devBaseline = p.freezeAcceptanceBaseline({partition: 'development'});
  assert.equal(devBaseline.samples[0].workpieceInstanceId, 'WP07');
  p.assignAcceptanceSample('wp07-ring', {partition: 'unassigned'});
  assert.throws(
    () => p.assignAcceptanceSample('wp07-ring', {partition: 'acceptance'}),
    /不能跨/,
  );

  // L3 image inheriting captureMode='sim' solely from L2 batch still triggers Sim-to-Real gate
  p.recordImportBatch({id: 'batch-sim', captureMode: 'sim', deliveryForm: 'lab_bench', defaultSplit: 'dev'});
  p.data.images.push({
    id: 'sim-inherited',
    name: 'sim_inherited.png',
    width: 32,
    height: 32,
    contentSha256: '5'.repeat(64),
    acquisition: normalizeImageAcquisition({schemaVersion: 2, batchId: 'batch-sim'}),
    expected: {categoryIds: ['ok'], provenance: {type: 'human', status: 'confirmed', ref: 'qa-sim'}},
  });
  assert.equal(imageEvidenceDomain(p.imageRecord('sim-inherited'), p), 'blender_sim');
  p.assignAcceptanceSample('sim-inherited', {partition: 'acceptance'});
  const accBaseline = p.freezeAcceptanceBaseline({
    partition: 'acceptance',
    units: [{id: 'sim-inherited', imageIds: ['sim-inherited']}],
  });
  assert.equal(accBaseline.domainSummary.containsSimulation, true);
  assert.equal(accBaseline.domainSummary.eligibleForFormalAcceptance, false);
});
