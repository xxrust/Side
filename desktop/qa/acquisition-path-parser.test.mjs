import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAcquisitionImportPaths, parsePhysicalTokens} from '../src/acquisition-path-parser.js';

test('factory standalone machine path parses hierarchy, SKU/Lot, camera slot, and defaults cameraId to cam-1 when omitted', () => {
  const withCam = parseAcquisitionImportPaths({
    rootDirectory: '/data/factory_captures',
    files: [
      {path: '/data/factory_captures/富士康/A车间/AOI-03/cam-top/LID200_LOT20261201/NG/001.bmp', relative: '富士康/A车间/AOI-03/cam-top/LID200_LOT20261201/NG/001.bmp', group: '富士康'},
      {path: '/data/factory_captures/富士康/A车间/AOI-03/cam-top/LID200_LOT20261201/OK/002.bmp', relative: '富士康/A车间/AOI-03/cam-top/LID200_LOT20261201/OK/002.bmp', group: '富士康'},
    ],
  });
  assert.equal(withCam.templateUsed, 'factory');
  assert.equal(withCam.degraded, false);
  assert.equal(withCam.defaults.deliveryForm, 'standalone_machine');
  assert.equal(withCam.defaults.captureMode, 'factory_prod');
  assert.deepEqual(withCam.defaults.location, {customer: '富士康', workshop: 'A车间', machineId: 'AOI-03'});
  assert.deepEqual(withCam.defaults.workpiece, {productSku: 'LID200', lotId: 'LOT20261201'});
  assert.equal(withCam.defaults.cameraId, 'cam-top');
  assert.deepEqual(withCam.summary.categories, ['NG', 'OK']);

  // Without camera level -> defaults to cam-1
  const noCam = parseAcquisitionImportPaths({
    rootDirectory: '/data/factory_captures',
    files: [
      {path: '/data/factory_captures/ACME/W2/Line3/AOI-05/SKU88_LOT09/OK/01.bmp', relative: 'ACME/W2/Line3/AOI-05/SKU88_LOT09/OK/01.bmp', group: 'ACME'},
    ],
  });
  assert.equal(noCam.templateUsed, 'factory');
  assert.deepEqual(noCam.defaults.location, {customer: 'ACME', workshop: 'W2', line: 'Line3', machineId: 'AOI-05'});
  assert.equal(noCam.defaults.cameraId, 'cam-1');
  assert.equal(noCam.files[0].cameraId, 'cam-1');
});

test('factory embedded module path splits <hostMachine>_<visionModule> cleanly without confusing AOI_03', () => {
  const embedded = parseAcquisitionImportPaths({
    rootDirectory: '/captures',
    files: [
      {path: '/captures/立讯/SMT车间/贴片机02_VM200/cam_2/SKU-A10_LOT2612/不良/001.bmp', relative: '立讯/SMT车间/贴片机02_VM200/cam_2/SKU-A10_LOT2612/不良/001.bmp', group: '立讯'},
    ],
  });
  assert.equal(embedded.templateUsed, 'factory');
  assert.equal(embedded.defaults.deliveryForm, 'embedded_module');
  assert.deepEqual(embedded.defaults.location, {customer: '立讯', workshop: 'SMT车间', machineId: '贴片机02'});
  assert.deepEqual(embedded.defaults.hostMachine, {name: '贴片机02', machineId: '贴片机02'});
  assert.deepEqual(embedded.defaults.visionModule, {moduleModel: 'VM200'});
  assert.equal(embedded.defaults.cameraId, 'cam_2');
  assert.deepEqual(embedded.summary.categories, ['不良']);

  // AOI_03 has numeric suffix and stays standalone_machine
  const standaloneUnderscore = parseAcquisitionImportPaths({
    rootDirectory: '/captures',
    files: [
      {path: '/captures/ACME/W1/AOI_03/SKU10_LOT01/PASS/001.bmp', relative: 'ACME/W1/AOI_03/SKU10_LOT01/PASS/001.bmp', group: 'ACME'},
    ],
  });
  assert.equal(standaloneUnderscore.defaults.deliveryForm, 'standalone_machine');
  assert.equal(standaloneUnderscore.defaults.location.machineId, 'AOI_03');
  assert.equal(standaloneUnderscore.defaults.visionModule, null);
});

test('short directories (1~2 levels) degrade gracefully to category labels without polluting location fields', () => {
  const short1 = parseAcquisitionImportPaths({
    rootDirectory: '/Users/engineer/Desktop/lid_samples',
    files: [
      {path: '/Users/engineer/Desktop/lid_samples/歪斜/001.bmp', relative: '歪斜/001.bmp', group: '歪斜'},
      {path: '/Users/engineer/Desktop/lid_samples/正常/002.bmp', relative: '正常/002.bmp', group: '正常'},
    ],
  });
  assert.equal(short1.templateUsed, 'short_fallback');
  assert.equal(short1.degraded, true);
  assert.equal(short1.defaults.location, null);
  assert.equal(short1.defaults.labRig, null);
  assert.equal(short1.defaults.cameraId, 'cam-1');
  assert.deepEqual(short1.summary.categories, ['歪斜', '正常']);

  const short2 = parseAcquisitionImportPaths({
    rootDirectory: '/tmp/batch_x',
    files: [
      {path: '/tmp/batch_x/划伤/班次A/01.bmp', relative: '划伤/班次A/01.bmp', group: '划伤'},
    ],
  });
  assert.equal(short2.templateUsed, 'short_fallback');
  assert.equal(short2.defaults.location, null);
  assert.equal(short2.files[0].inferredCategory, '划伤');
});

test('order-independent physical token parser handles exposure, gain, angle, polarizer, camera slots, and multi-light combos', () => {
  // Exposure variants
  assert.equal(parsePhysicalTokens('exp2500').exposureUs, 2500);
  assert.equal(parsePhysicalTokens('exp_2500us').exposureUs, 2500);
  assert.equal(parsePhysicalTokens('2500us').exposureUs, 2500);
  assert.equal(parsePhysicalTokens('2.5ms').exposureUs, 2500);
  assert.equal(parsePhysicalTokens('coax_2500us').exposureUs, 2500);
  assert.deepEqual(parsePhysicalTokens('coax_2500us').activeLights, [{type: 'coaxial'}]);

  // Gain variants
  assert.equal(parsePhysicalTokens('g3').gainDb, 3);
  assert.equal(parsePhysicalTokens('gain3').gainDb, 3);
  assert.equal(parsePhysicalTokens('gain3db').gainDb, 3);
  assert.equal(parsePhysicalTokens('3db').gainDb, 3);
  assert.equal(parsePhysicalTokens('pkg3').gainDb, null);

  // Angle variants
  assert.equal(parsePhysicalTokens('30deg').angleDeg, 30);
  assert.equal(parsePhysicalTokens('30度').angleDeg, 30);

  // Camera slots (including cam-back NOT colliding with backlight)
  assert.deepEqual(parsePhysicalTokens('cam-top').cameras, ['cam-top']);
  assert.deepEqual(parsePhysicalTokens('cam-side').cameras, ['cam-side']);
  assert.deepEqual(parsePhysicalTokens('cam1').cameras, ['cam1']);
  assert.deepEqual(parsePhysicalTokens('cam_2').cameras, ['cam_2']);
  const camBack = parsePhysicalTokens('cam-back');
  assert.deepEqual(camBack.cameras, ['cam-back']);
  assert.deepEqual(camBack.activeLights, []);

  // Multi-light combo and order independence
  const a = parsePhysicalTokens('coax180+ring60_30deg_g3_exp2500us_pol');
  const b = parsePhysicalTokens('pol_2.5ms_30度_gain3db_ring60+coax180');
  assert.equal(a.exposureUs, 2500);
  assert.equal(b.exposureUs, 2500);
  assert.equal(a.gainDb, 3);
  assert.equal(b.gainDb, 3);
  assert.equal(a.angleDeg, 30);
  assert.equal(b.angleDeg, 30);
  assert.equal(a.polarizer, true);
  assert.equal(b.polarizer, true);
  const sortLights = arr => [...arr].sort((x, y) => x.type.localeCompare(y.type));
  assert.deepEqual(sortLights(a.activeLights), [
    {type: 'coaxial', intensity: 180, polarizer: true},
    {type: 'ring', intensity: 60, polarizer: true},
  ]);
  assert.deepEqual(sortLights(b.activeLights), sortLights(a.activeLights));

  // Chinese light keywords
  const zh = parsePhysicalTokens('偏振_同轴180+环形60_30度_2500us');
  assert.equal(zh.exposureUs, 2500);
  assert.equal(zh.angleDeg, 30);
  assert.equal(zh.polarizer, true);
  assert.deepEqual(sortLights(zh.activeLights), [
    {type: 'coaxial', intensity: 180, polarizer: true},
    {type: 'ring', intensity: 60, polarizer: true},
  ]);
});

test('same-workpiece auto-grouping supports both Habit A (same dir suffix) and Habit B (split condition/camera dirs) without merging OK/NG classes', () => {
  // Habit A: same directory, different condition suffix
  const habitA = parseAcquisitionImportPaths({
    rootDirectory: '/lab/实验室1/bench-A/exp-20261213',
    files: [
      {path: '/lab/实验室1/bench-A/exp-20261213/WP07__coax_exp1500.bmp', relative: 'WP07__coax_exp1500.bmp', group: 'exp-20261213'},
      {path: '/lab/实验室1/bench-A/exp-20261213/WP07__ring30_exp2500.bmp', relative: 'WP07__ring30_exp2500.bmp', group: 'exp-20261213'},
      {path: '/lab/实验室1/bench-A/exp-20261213/WP08_coax_exp1500.bmp', relative: 'WP08_coax_exp1500.bmp', group: 'exp-20261213'},
      {path: '/lab/实验室1/bench-A/exp-20261213/WP08_ring30_exp2500.bmp', relative: 'WP08_ring30_exp2500.bmp', group: 'exp-20261213'},
    ],
  });
  assert.equal(habitA.templateUsed, 'lab');
  assert.equal(habitA.defaults.captureMode, 'lab_bench');
  assert.equal(habitA.defaults.experimentId, 'exp-20261213');
  assert.equal(habitA.defaults.labRig.labId, '实验室1');
  assert.equal(habitA.defaults.labRig.benchId, 'bench-A');
  assert.equal(habitA.summary.multiConditionGroupCount, 2);
  assert.equal(habitA.files[0].workpieceInstanceId, 'WP07');
  assert.equal(habitA.files[0].captureSlot, 'coax_exp1500');
  assert.equal(habitA.files[0].exposureUs, 1500);
  assert.equal(habitA.files[0].activeLights[0].type, 'coaxial');
  assert.equal(habitA.files[1].workpieceInstanceId, 'WP07');
  assert.equal(habitA.files[1].captureSlot, 'ring30_exp2500');
  assert.equal(habitA.files[1].exposureUs, 2500);
  assert.equal(habitA.files[1].activeLights[0].type, 'ring');
  assert.equal(habitA.files[2].workpieceInstanceId, 'WP08');
  assert.equal(habitA.files[3].workpieceInstanceId, 'WP08');

  // Habit B (lighting directories)
  const habitBLight = parseAcquisitionImportPaths({
    rootDirectory: '/lab/exp-lighting',
    files: [
      {path: '/lab/exp-lighting/coax_exp1500/007.bmp', relative: 'coax_exp1500/007.bmp', group: 'coax_exp1500'},
      {path: '/lab/exp-lighting/ring30_exp2500/007.bmp', relative: 'ring30_exp2500/007.bmp', group: 'ring30_exp2500'},
    ],
  });
  assert.equal(habitBLight.summary.multiConditionGroupCount, 1);
  assert.equal(habitBLight.files[0].workpieceInstanceId, '007');
  assert.equal(habitBLight.files[0].captureSlot, 'coax_exp1500');
  assert.equal(habitBLight.files[0].groupingHabit, 'split_dir_same_name');
  assert.equal(habitBLight.files[1].workpieceInstanceId, '007');
  assert.equal(habitBLight.files[1].captureSlot, 'ring30_exp2500');

  // Habit B (camera directories)
  const habitBCam = parseAcquisitionImportPaths({
    rootDirectory: '/factory/ACME/W1/AOI-01',
    files: [
      {path: '/factory/ACME/W1/AOI-01/cam-top/007.bmp', relative: 'cam-top/007.bmp', group: 'cam-top'},
      {path: '/factory/ACME/W1/AOI-01/cam-side/007.bmp', relative: 'cam-side/007.bmp', group: 'cam-side'},
    ],
  });
  assert.equal(habitBCam.summary.multiConditionGroupCount, 1);
  assert.equal(habitBCam.files[0].workpieceInstanceId, '007');
  assert.equal(habitBCam.files[0].cameraId, 'cam-top');
  assert.equal(habitBCam.files[1].workpieceInstanceId, '007');
  assert.equal(habitBCam.files[1].cameraId, 'cam-side');

  // Guard: OK/007.bmp & NG/007.bmp are NOT merged into the same workpieceInstanceId
  const separateClasses = parseAcquisitionImportPaths({
    rootDirectory: '/samples',
    files: [
      {path: '/samples/OK/007.bmp', relative: 'OK/007.bmp', group: 'OK'},
      {path: '/samples/NG/007.bmp', relative: 'NG/007.bmp', group: 'NG'},
    ],
  });
  assert.equal(separateClasses.summary.multiConditionGroupCount, 0);
  assert.equal(separateClasses.files[0].workpieceInstanceId, null);
  assert.equal(separateClasses.files[1].workpieceInstanceId, null);
});

test('L1 profile auto-matching recommends best matching existing profile across factory, embedded, and lab scenarios', () => {
  const existingProfiles = [
    {
      id: 'p-factory-1',
      name: '富士康 A车间 AOI-03',
      captureMode: 'factory_prod',
      deliveryForm: 'standalone_machine',
      location: {customer: '富士康', workshop: 'A车间', machineId: 'AOI-03'},
      cameras: [{cameraId: 'cam-top', lights: []}],
    },
    {
      id: 'p-embedded-1',
      name: '立讯 贴片机02 VM200',
      captureMode: 'factory_prod',
      deliveryForm: 'embedded_module',
      location: {customer: '立讯', workshop: 'SMT车间', machineId: '贴片机02'},
      hostMachine: {name: '贴片机02', machineId: '贴片机02'},
      visionModule: {moduleModel: 'VM200'},
      cameras: [{cameraId: 'cam-1', lights: []}],
    },
    {
      id: 'p-lab-1',
      name: '实验室1 bench-A',
      captureMode: 'lab_bench',
      deliveryForm: 'lab_bench',
      labRig: {labId: '实验室1', benchId: 'bench-A'},
      cameras: [{cameraId: 'cam-1', lights: []}],
    },
  ];

  const mFactory = parseAcquisitionImportPaths({
    rootDirectory: '/data',
    files: [{path: '/data/富士康/A车间/AOI-03/cam-top/LID_LOT1/NG/01.bmp', relative: '富士康/A车间/AOI-03/cam-top/LID_LOT1/NG/01.bmp', group: '富士康'}],
    existingProfiles,
  });
  assert.equal(mFactory.matchedProfileId, 'p-factory-1');

  const mEmbedded = parseAcquisitionImportPaths({
    rootDirectory: '/data',
    files: [{path: '/data/立讯/SMT车间/贴片机02_VM200/SKU1_LOT2/OK/01.bmp', relative: '立讯/SMT车间/贴片机02_VM200/SKU1_LOT2/OK/01.bmp', group: '立讯'}],
    existingProfiles,
  });
  assert.equal(mEmbedded.matchedProfileId, 'p-embedded-1');

  const mLab = parseAcquisitionImportPaths({
    rootDirectory: '/lab/实验室1/bench-A/exp-01',
    files: [{path: '/lab/实验室1/bench-A/exp-01/coax_exp1500/01.bmp', relative: 'coax_exp1500/01.bmp', group: 'coax_exp1500'}],
    existingProfiles,
  });
  assert.equal(mLab.matchedProfileId, 'p-lab-1');

  // Unmatched short directory must not falsely select any profile
  const mNone = parseAcquisitionImportPaths({
    rootDirectory: '/tmp/quick',
    files: [{path: '/tmp/quick/NG/01.bmp', relative: 'NG/01.bmp', group: 'NG'}],
    existingProfiles,
  });
  assert.equal(mNone.matchedProfileId, null);
});
