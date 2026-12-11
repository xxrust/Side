import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {compileWorkpiecePlan} from '../src/workpiece-plan.js';
import {normalizeStructuredLayers, structuredLayersContract} from '../src/structured-result-layers.js';
import {compileFactoryBundle} from '../src/factory/bundle-contract.js';
import {layoutFlowchart, mountFlowchart} from '../src/v2/tui-flowchart.js';
import {createRequire} from 'node:module';

const desktop = path.resolve(import.meta.dirname, '..');

function baseMultiWorkpiecePlan(multiplicity) {
  return {
    id: 'tray-4x5-multi-workpiece',
    execution: {
      unit: 'workpiece',
      dataContracts: 'required',
      inputSlots: [{id: 'image', required: true}],
      ...(multiplicity !== undefined ? {multiplicity} : {}),
    },
    operatorGraph: {
      nodes: [
        {
          id: 'detect_slots',
          title: '料盘槽位切分与独立检测',
          nativePlan: {
            backend: 'rust-native',
            plan: {nodes: [{op: 'tray.detect', params: {}}]},
          },
          expected_outputs: [
            {id: 'tray_result', type: 'evidence', dataContract: {kind: 'json'}},
          ],
          justification: {
            tool: {
              reason: '按 4×5 槽位切分 20 个独立工件实例并隔离单件故障。',
              expectedEvidence: [{kind: 'artifact', type: 'evidence', id: 'tray_result'}],
            },
            parameters: [],
            boundaries: [
              {
                condition: '单穴空料归 EMPTY，单穴失败仅阻断本实例。',
                check: {kind: 'artifact', type: 'evidence', id: 'tray_result'},
                onFailure: 'UNKNOWN',
              },
            ],
          },
        },
      ],
      edges: [],
    },
    metricBindings: [{metric: 'pass', nodeId: 'detect_slots', path: 'pass'}],
    classificationSpec: {
      schema: 'agentcv-classification-spec-1',
      id: 'tray-ok-ng',
      provenance: [{type: 'human', status: 'confirmed', ref: 'QA platform multi-workpiece contract test'}],
      categories: [
        {id: 'OK', label: '合格', quality: 'good'},
        {id: 'NG', label: '不良', quality: 'bad'},
      ],
      metrics: [{id: 'pass', type: 'boolean'}],
      rules: [
        {id: 'r_ok', categoryId: 'OK', when: {metric: 'pass', equals: true}},
        {id: 'r_ng', categoryId: 'NG', when: {metric: 'pass', equals: false}},
      ],
      coverage: {policy: 'exhaustive'},
      missing: {NOT_FOUND: 'NG', MISSING: 'NG', SKIPPED: 'NG'},
      conflicts: {mode: 'priority', priority: ['r_ng', 'r_ok']},
      aggregation: {mode: 'priority', priority: ['NG', 'OK']},
      fault: {exit: 'FAULT'},
    },
  };
}

test('built-in CV skill and engineering ontology codify CaptureFrame vs independent WorkpieceInstance rules', () => {
  const skillDir = path.join(desktop, 'agent-packages/agentcv-cv/skills/cv');
  const skillMd = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  const modelMd = fs.readFileSync(path.join(skillDir, 'references/engineering-model.md'), 'utf8');
  const modelJson = JSON.parse(fs.readFileSync(path.join(skillDir, 'references/engineering-model.json'), 'utf8'));
  const layersMd = fs.readFileSync(path.join(skillDir, 'references/structured-layers.md'), 'utf8');

  assert.match(skillMd, /WorkpieceInstance/);
  assert.match(skillMd, /isolateInstanceFailures/);
  assert.match(skillMd, /EMPTY/);
  assert.match(modelMd, /CaptureFrame/);
  assert.match(modelMd, /WorkpieceInstance/);
  assert.ok(modelJson.entities.includes('CaptureFrame'));
  assert.ok(modelJson.entities.includes('WorkpieceInstance'));
  assert.ok(modelJson.entities.includes('SlotDefinition'));
  assert.ok(modelJson.entities.includes('InstancePose'));
  assert.ok(modelJson.relations.some(r => r.subject === 'CaptureFrame' && r.predicate === 'containsInstance' && r.object === 'WorkpieceInstance'));
  assert.ok(modelJson.relations.some(r => r.subject === 'WorkpieceInstance' && r.predicate === 'hasPose' && r.object === 'InstancePose'));
  assert.match(layersMd, /instanceId/);
  assert.match(layersMd, /slot/);
  assert.match(layersMd, /instanceCondition/);
  assert.match(layersMd, /pose/);
});

test('workpiece plan compiler accepts 20-workpiece tray-grid and enforces failure isolation and grid dimensions', () => {
  const validTray = compileWorkpiecePlan(baseMultiWorkpiecePlan({
    mode: 'tray-grid',
    rows: 4,
    cols: 5,
    slotOrder: 'row-major',
    allowEmptySlots: true,
    isolateInstanceFailures: true,
    maxInstancesPerFrame: 20,
  }));
  assert.equal(validTray.ok, true, JSON.stringify(validTray.errors));

  const validDynamic = compileWorkpiecePlan(baseMultiWorkpiecePlan({
    mode: 'dynamic-multi',
    isolateInstanceFailures: true,
    maxInstancesPerFrame: 50,
  }));
  assert.equal(validDynamic.ok, true, JSON.stringify(validDynamic.errors));

  const missingGrid = compileWorkpiecePlan(baseMultiWorkpiecePlan({
    mode: 'tray-grid',
    isolateInstanceFailures: true,
  }));
  assert.equal(missingGrid.ok, false);
  assert.ok(missingGrid.errors.some(e => e.code === 'MULTIPLICITY_GRID_REQUIRED'));

  const noIsolation = compileWorkpiecePlan(baseMultiWorkpiecePlan({
    mode: 'dynamic-multi',
    isolateInstanceFailures: false,
  }));
  assert.equal(noIsolation.ok, false);
  assert.ok(noIsolation.errors.some(e => e.code === 'MULTIPLICITY_FAILURE_ISOLATION_REQUIRED'));
});

test('structured layers and factory bundle preserve first-class instanceId and 4x5 tray slots without left/middle/right prefixes', () => {
  assert.ok(structuredLayersContract.$defs.object.properties.instanceId);
  assert.ok(structuredLayersContract.$defs.object.properties.slot);

  const image = {id: 'tray-frame-1', name: 'tray20.bmp', width: 2448, height: 2048};
  const objects = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 5; c++) {
      const idx = r * 5 + c;
      const slotId = `R${r + 1}C${c + 1}`;
      objects.push({
        id: `part-${slotId}`,
        type: 'roi',
        instanceId: `wp-${slotId}`,
        slot: {id: slotId, row: r, col: c, index: idx},
        coordinateSpace: {imageId: image.id, kind: 'original-image-pixels', unit: 'px'},
        geometry: {
          points: [
            {x: 100 + c * 400, y: 100 + r * 400},
            {x: 350 + c * 400, y: 100 + r * 400},
            {x: 350 + c * 400, y: 350 + r * 400},
            {x: 100 + c * 400, y: 350 + r * 400},
          ],
        },
      });
    }
  }

  const run = {
    runId: 'run-tray-20',
    schemeNodeId: 'detect_slots',
    imageId: image.id,
    sourceBinding: {images: [{imageId: image.id, width: image.width, height: image.height}]},
    structuredLayers: [{id: 'tray-20-layer', imageId: image.id, sourceId: image.id, stepId: 'detect#1', objects}],
    result: {pass: true},
  };

  const normalized = normalizeStructuredLayers(run, {images: [image]});
  assert.equal(normalized[0].objects.length, 20);
  assert.equal(normalized[0].objects[12].instanceId, 'wp-R3C3');
  assert.deepEqual(normalized[0].objects[12].slot, {id: 'R3C3', row: 2, col: 2, index: 12});

  // Invalid slot or empty instanceId must be rejected by platform validator
  const badSlotRun = structuredClone(run);
  badSlotRun.structuredLayers[0].objects[0].slot = {id: 'R1C1', row: -1};
  assert.throws(() => normalizeStructuredLayers(badSlotRun, {images: [image]}), /slot\.row/);

  const badInstRun = structuredClone(run);
  badInstRun.structuredLayers[0].objects[0].instanceId = '';
  assert.throws(() => normalizeStructuredLayers(badInstRun, {images: [image]}), /instanceId/);

  // Factory bundle preserves execution.multiplicity and explicit instanceId/slot on overlays
  const plan = baseMultiWorkpiecePlan({
    mode: 'tray-grid',
    rows: 4,
    cols: 5,
    allowEmptySlots: true,
    isolateInstanceFailures: true,
  });
  const bundle = compileFactoryBundle({
    name: '20穴载盘检测',
    activeId: image.id,
    images: [image],
    purposeScheme: plan,
    algorithmRuns: [run],
  });
  assert.deepEqual(bundle.contracts.input.multiplicity, plan.execution.multiplicity);
  const ov12 = bundle.goldenSamples[0].overlays.find(o => o.id === 'part-R3C3');
  assert.equal(ov12.instanceId, 'wp-R3C3');
  assert.deepEqual(ov12.slot, {id: 'R3C3', row: 2, col: 2, index: 12});
});

test('Python cv-runtime validates first-class instanceId and slot on save_layers and rejects malformed slot', () => {
  const pythonBin = path.join(desktop, 'runtime/python/bin/python3');
  if (!fs.existsSync(pythonBin)) return;
  const imgBytes = fs.readFileSync(path.join(desktop, '../research/opencv-traditional-10-2026-10-25/assets/box.png'));
  const image = {id: 'py-tray-img', name: 'box.png', width: 324, height: 223, dataUrl: 'data:image/png;base64,' + imgBytes.toString('base64')};
  const runPy = badSlot => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentcv-multi-slot-'));
    const code = `
with step('tray-slots'):
    objs = []
    for idx in range(20):
        r, c = divmod(idx, 5)
        slot = {'id': f'R{r+1}C{c+1}', 'row': -1 if parameters.get('badSlot') and idx == 0 else r, 'col': c, 'index': idx}
        objs.append({
            'id': f'part-{idx}',
            'type': 'roi',
            'instanceId': f'wp-R{r+1}C{c+1}',
            'slot': slot,
            'geometry': {'points': [{'x': 10.0, 'y': 10.0}, {'x': 40.0, 'y': 10.0}, {'x': 40.0, 'y': 40.0}]}
        })
    save_layers('tray-layer', [{'id': 'tray-20', 'objects': objs}])
result = {'count': 20}
`;
    fs.writeFileSync(path.join(dir, 'request.json'), JSON.stringify({
      runId: 'py-tray-run',
      title: 'tray-20',
      code,
      images: [image],
      sourceBinding: {images: [{imageId: image.id, width: image.width, height: image.height}]},
      parameters: {badSlot},
    }));
    const exec = spawnSync(pythonBin, [path.join(desktop, 'scripts/cv-runtime.py'), '--run', path.join(dir, 'request.json'), dir], {encoding: 'utf8', timeout: 30000});
    assert.equal(exec.status, 0, exec.stderr);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));
    fs.rmSync(dir, {recursive: true, force: true});
    return report;
  };

  const ok = runPy(false);
  assert.equal(ok.status, 'SUCCEEDED', JSON.stringify(ok.error));
  assert.equal(ok.structuredLayers[0].objects.length, 20);
  assert.equal(ok.structuredLayers[0].objects[19].instanceId, 'wp-R4C5');
  assert.deepEqual(ok.structuredLayers[0].objects[19].slot, {id: 'R4C5', row: 3, col: 4, index: 19});

  const bad = runPy(true);
  assert.equal(bad.status, 'FAILED');
  assert.equal(bad.error.type, 'StructuredLayerContractError');
  assert.match(bad.error.details.path, /slot\.row/);
});

test('task-neutral dynamic-multi covers static microscope inspection (no pose/slot) and optional guidance pose across JS and Python', () => {
  const validMicroscope = compileWorkpiecePlan(baseMultiWorkpiecePlan({
    mode: 'dynamic-multi',
    ordering: 'reading-order',
    borderOrOverlapPolicy: 'exclude-from-yield',
    isolateInstanceFailures: true,
    maxInstancesPerFrame: 80,
  }));
  assert.equal(validMicroscope.ok, true, JSON.stringify(validMicroscope.errors));

  const validGuided = compileWorkpiecePlan(baseMultiWorkpiecePlan({
    mode: 'dynamic-multi',
    ordering: 'downstream-first',
    borderOrOverlapPolicy: 'exclude-from-yield',
    emitPose: true,
    conveyorTracking: true,
    isolateInstanceFailures: true,
    maxInstancesPerFrame: 40,
  }));
  assert.equal(validGuided.ok, true, JSON.stringify(validGuided.errors));

  const fakeGridOnDynamic = compileWorkpiecePlan(baseMultiWorkpiecePlan({
    mode: 'dynamic-multi',
    rows: 4,
    cols: 5,
    isolateInstanceFailures: true,
  }));
  assert.equal(fakeGridOnDynamic.ok, false);
  assert.ok(fakeGridOnDynamic.errors.some(e => e.code === 'MULTIPLICITY_DYNAMIC_NO_GRID'));

  // 1) Static microscope one-shot multi-specimen defect inspection: NO slot, NO pose, uses instanceCondition
  const microImg = {id: 'micro-frame-1', name: 'slide.bmp', width: 2448, height: 2048};
  const microObjects = [
    {
      id: 'spec-1',
      type: 'roi',
      instanceId: 'specimen-001',
      instanceCondition: {evaluable: true},
      coordinateSpace: {imageId: microImg.id, kind: 'original-image-pixels', unit: 'px'},
      geometry: {points: [{x: 380, y: 260}, {x: 445, y: 260}, {x: 445, y: 316}, {x: 380, y: 316}]},
    },
    {
      id: 'spec-2',
      type: 'roi',
      instanceId: 'specimen-002',
      instanceCondition: {evaluable: false, reason: 'CLIPPED_BORDER'},
      coordinateSpace: {imageId: microImg.id, kind: 'original-image-pixels', unit: 'px'},
      geometry: {points: [{x: 0, y: 120}, {x: 42, y: 120}, {x: 42, y: 180}, {x: 0, y: 180}]},
    },
  ];
  const microRun = {
    runId: 'run-micro-1',
    schemeNodeId: 'detect_slots',
    imageId: microImg.id,
    sourceBinding: {images: [{imageId: microImg.id, width: microImg.width, height: microImg.height}]},
    structuredLayers: [{id: 'micro-specimens', imageId: microImg.id, sourceId: microImg.id, stepId: 'inspect#1', objects: microObjects}],
    result: {pass: true},
  };
  const normMicro = normalizeStructuredLayers(microRun, {images: [microImg]});
  assert.equal(normMicro[0].objects[0].slot, undefined);
  assert.equal(normMicro[0].objects[0].pose, undefined);
  assert.deepEqual(normMicro[0].objects[0].instanceCondition, {evaluable: true});
  assert.deepEqual(normMicro[0].objects[1].instanceCondition, {evaluable: false, reason: 'CLIPPED_BORDER'});

  const badCondRun = structuredClone(microRun);
  badCondRun.structuredLayers[0].objects[1].instanceCondition = {evaluable: 'no'};
  assert.throws(() => normalizeStructuredLayers(badCondRun, {images: [microImg]}), /instanceCondition\.evaluable/);

  const microBundle = compileFactoryBundle({
    name: '显微镜一次采图多样本瑕疵检出',
    activeId: microImg.id,
    images: [microImg],
    purposeScheme: baseMultiWorkpiecePlan({
      mode: 'dynamic-multi',
      ordering: 'reading-order',
      borderOrOverlapPolicy: 'exclude-from-yield',
      isolateInstanceFailures: true,
    }),
    algorithmRuns: [microRun],
  });
  assert.equal(microBundle.contracts.input.multiplicity.mode, 'dynamic-multi');
  assert.equal(microBundle.contracts.input.multiplicity.borderOrOverlapPolicy, 'exclude-from-yield');
  assert.equal(microBundle.contracts.input.multiplicity.emitPose, undefined);
  const microOv2 = microBundle.goldenSamples[0].overlays.find(o => o.id === 'spec-2');
  assert.equal(microOv2.instanceId, 'specimen-002');
  assert.equal(microOv2.pose, undefined);
  assert.deepEqual(microOv2.instanceCondition, {evaluable: false, reason: 'CLIPPED_BORDER'});

  // 2) Optional guidance-enabled dynamic-multi: pure geometric pose + orthogonal instanceCondition
  const guidedImg = {id: 'guided-frame-1', name: 'conveyor.bmp', width: 2048, height: 1536};
  const guidedRun = {
    runId: 'run-guided-1',
    schemeNodeId: 'detect_slots',
    imageId: guidedImg.id,
    sourceBinding: {images: [{imageId: guidedImg.id, width: guidedImg.width, height: guidedImg.height}]},
    structuredLayers: [{
      id: 'guided-parts',
      imageId: guidedImg.id,
      sourceId: guidedImg.id,
      stepId: 'locate#1',
      objects: [
        {
          id: 'part-1',
          type: 'roi',
          instanceId: 'part-001',
          instanceCondition: {evaluable: true},
          pose: {x: 412.5, y: 288.0, thetaDeg: 27.4, unit: 'px'},
          coordinateSpace: {imageId: guidedImg.id, kind: 'original-image-pixels', unit: 'px'},
          geometry: {points: [{x: 380, y: 260}, {x: 445, y: 260}, {x: 445, y: 316}, {x: 380, y: 316}]},
        },
        {
          id: 'part-2',
          type: 'roi',
          instanceId: 'part-002',
          instanceCondition: {evaluable: false, reason: 'OVERLAPPED'},
          pose: {x: 820.0, y: 410.0, thetaDeg: -14.2, unit: 'px'},
          coordinateSpace: {imageId: guidedImg.id, kind: 'original-image-pixels', unit: 'px'},
          geometry: {points: [{x: 790, y: 380}, {x: 850, y: 380}, {x: 850, y: 440}, {x: 790, y: 440}]},
        },
      ],
    }],
    result: {pass: true},
  };
  const normGuided = normalizeStructuredLayers(guidedRun, {images: [guidedImg]});
  assert.deepEqual(normGuided[0].objects[0].pose, {x: 412.5, y: 288.0, thetaDeg: 27.4, unit: 'px'});
  assert.deepEqual(normGuided[0].objects[1].instanceCondition, {evaluable: false, reason: 'OVERLAPPED'});

  const badPoseUnit = structuredClone(guidedRun);
  badPoseUnit.structuredLayers[0].objects[0].pose.unit = 'cm';
  assert.throws(() => normalizeStructuredLayers(badPoseUnit, {images: [guidedImg]}), /pose\.unit/);

  const badPoseExtraKey = structuredClone(guidedRun);
  badPoseExtraKey.structuredLayers[0].objects[0].pose.pickable = true;
  assert.throws(() => normalizeStructuredLayers(badPoseExtraKey, {images: [guidedImg]}), /pose/);

  const guidedBundle = compileFactoryBundle({
    name: '散料定位与引导',
    activeId: guidedImg.id,
    images: [guidedImg],
    purposeScheme: baseMultiWorkpiecePlan({
      mode: 'dynamic-multi',
      ordering: 'downstream-first',
      borderOrOverlapPolicy: 'exclude-from-yield',
      emitPose: true,
      conveyorTracking: true,
      isolateInstanceFailures: true,
    }),
    algorithmRuns: [guidedRun],
  });
  assert.equal(guidedBundle.contracts.input.multiplicity.emitPose, true);
  const ov2 = guidedBundle.goldenSamples[0].overlays.find(o => o.id === 'part-2');
  assert.equal(ov2.instanceId, 'part-002');
  assert.deepEqual(ov2.instanceCondition, {evaluable: false, reason: 'OVERLAPPED'});
  assert.deepEqual(ov2.pose, {x: 820.0, y: 410.0, thetaDeg: -14.2, unit: 'px'});

  // 3) Live Python cv-runtime parity for instanceCondition and pure geometric pose
  const pythonBin = path.join(desktop, 'runtime/python/bin/python3');
  if (!fs.existsSync(pythonBin)) return;
  const imgBytes = fs.readFileSync(path.join(desktop, '../research/opencv-traditional-10-2026-10-25/assets/box.png'));
  const pyImg = {id: 'py-dyn-img', name: 'box.png', width: 324, height: 223, dataUrl: 'data:image/png;base64,' + imgBytes.toString('base64')};
  const runPy = mode => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentcv-dyn-multi-'));
    const code = `
with step('dynamic-multi'):
    m = parameters['mode']
    if m == 'microscope':
        obj = {
            'id': 's1', 'type': 'roi', 'instanceId': 'specimen-001',
            'instanceCondition': {'evaluable': False, 'reason': 'CLIPPED_BORDER'},
            'geometry': {'points': [{'x': 0.0, 'y': 40.0}, {'x': 30.0, 'y': 40.0}, {'x': 30.0, 'y': 80.0}]}
        }
    elif m == 'bad_cond':
        obj = {
            'id': 's1', 'type': 'roi', 'instanceId': 'specimen-001',
            'instanceCondition': {'evaluable': 'nope'},
            'geometry': {'points': [{'x': 10.0, 'y': 40.0}, {'x': 30.0, 'y': 40.0}, {'x': 30.0, 'y': 80.0}]}
        }
    elif m == 'guided':
        obj = {
            'id': 'p1', 'type': 'roi', 'instanceId': 'part-001',
            'instanceCondition': {'evaluable': False, 'reason': 'TOUCHING'},
            'pose': {'x': 120.5, 'y': 95.0, 'thetaDeg': 15.0, 'unit': 'px'},
            'geometry': {'points': [{'x': 100.0, 'y': 80.0}, {'x': 140.0, 'y': 80.0}, {'x': 140.0, 'y': 110.0}]}
        }
    else:
        obj = {
            'id': 'p1', 'type': 'roi', 'instanceId': 'part-001',
            'pose': {'x': 120.5, 'y': 95.0, 'unit': 'px', 'pickable': True},
            'geometry': {'points': [{'x': 100.0, 'y': 80.0}, {'x': 140.0, 'y': 80.0}, {'x': 140.0, 'y': 110.0}]}
        }
    save_layers('dyn-layer', [{'id': 'items', 'objects': [obj]}])
result = {'count': 1}
`;
    fs.writeFileSync(path.join(dir, 'request.json'), JSON.stringify({
      runId: 'py-dyn-run-' + mode,
      title: 'dyn-multi-' + mode,
      code,
      images: [pyImg],
      sourceBinding: {images: [{imageId: pyImg.id, width: pyImg.width, height: pyImg.height}]},
      parameters: {mode},
    }));
    const exec = spawnSync(pythonBin, [path.join(desktop, 'scripts/cv-runtime.py'), '--run', path.join(dir, 'request.json'), dir], {encoding: 'utf8', timeout: 30000});
    assert.equal(exec.status, 0, exec.stderr);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));
    fs.rmSync(dir, {recursive: true, force: true});
    return report;
  };

  const pyMicro = runPy('microscope');
  assert.equal(pyMicro.status, 'SUCCEEDED', JSON.stringify(pyMicro.error));
  assert.deepEqual(pyMicro.structuredLayers[0].objects[0].instanceCondition, {evaluable: false, reason: 'CLIPPED_BORDER'});
  assert.equal(pyMicro.structuredLayers[0].objects[0].pose, undefined);

  const pyBadCond = runPy('bad_cond');
  assert.equal(pyBadCond.status, 'FAILED');
  assert.match(pyBadCond.error.details.path, /instanceCondition\.evaluable/);

  const pyGuided = runPy('guided');
  assert.equal(pyGuided.status, 'SUCCEEDED', JSON.stringify(pyGuided.error));
  assert.deepEqual(pyGuided.structuredLayers[0].objects[0].pose, {x: 120.5, y: 95.0, thetaDeg: 15.0, unit: 'px'});
  assert.deepEqual(pyGuided.structuredLayers[0].objects[0].instanceCondition, {evaluable: false, reason: 'TOUCHING'});

  const pyBadPoseExtra = runPy('bad_pose_extra');
  assert.equal(pyBadPoseExtra.status, 'FAILED');
  assert.match(pyBadPoseExtra.error.details.path, /pose/);
});

test('Sample-Is-Not-Population principle is codified in skills and enforced via compile-time sample-overfit warnings', () => {
  const skillDir = path.join(desktop, 'agent-packages/agentcv-cv/skills/cv');
  const skillMd = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  const commonMd = fs.readFileSync(path.join(skillDir, 'references/common-understanding.md'), 'utf8');
  const wfMd = fs.readFileSync(path.join(skillDir, 'references/project-workflow.md'), 'utf8');
  const modelJson = JSON.parse(fs.readFileSync(path.join(skillDir, 'references/engineering-model.json'), 'utf8'));

  assert.match(skillMd, /样例图不是全集/);
  assert.match(commonMd, /样例图不是全集/);
  assert.match(wfMd, /面向未知来图设计流程体/);
  assert.ok(modelJson.source.corrections.some(c => /sample-is-not-population/i.test(c)));

  const overfitPlan = baseMultiWorkpiecePlan({
    mode: 'dynamic-multi',
    ordering: 'reading-order',
    borderOrOverlapPolicy: 'exclude-from-yield',
    isolateInstanceFailures: true,
  });
  overfitPlan.operatorGraph.nodes[0].title = '定位三颗晶振与 Kovar 内缘';
  delete overfitPlan.operatorGraph.nodes[0].nativePlan;
  overfitPlan.operatorGraph.nodes[0].code = `
if len(parts) == 3:
    save_layers('l', [{'id': 'l', 'objects': [{'id': 'left_rim'}, {'id': 'middle_rim'}, {'id': 'right_rim'}]}])
result = {'pass': True}
`;
  const compiled = compileWorkpiecePlan(overfitPlan);
  assert.equal(compiled.ok, true, JSON.stringify(compiled.errors));
  assert.ok(compiled.warnings.some(w => w.code === 'SAMPLE_OVERFIT_FIXED_COUNT'), JSON.stringify(compiled.warnings));
  assert.ok(compiled.warnings.some(w => w.code === 'SAMPLE_OVERFIT_POSITIONAL_KEYS'), JSON.stringify(compiled.warnings));
});

test('graph-level ForEach (executionScope + forEach + in-process for_each_instance) is recommended in skills, validated by compiler, rendered on flowchart, and isolates crashes in Python', () => {
  const skillDir = path.join(desktop, 'agent-packages/agentcv-cv/skills/cv');
  assert.match(fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8'), /三段式图级循环/);
  assert.match(fs.readFileSync(path.join(skillDir, 'references/execution.md'), 'utf8'), /for_each_instance/);
  assert.match(fs.readFileSync(path.join(skillDir, 'references/project-workflow.md'), 'utf8'), /executionScope: "per-instance"/);

  // 1) Compiler validates valid ForEach three-stage plan cleanly with 0 MULTIPLICITY_PREFER_FOREACH warning
  const fePlan = baseMultiWorkpiecePlan({
    mode: 'dynamic-multi',
    ordering: 'reading-order',
    borderOrOverlapPolicy: 'exclude-from-yield',
    isolateInstanceFailures: true,
  });
  fePlan.operatorGraph.nodes = [
    {
      id: 'discover',
      title: '动态发现实例',
      executionScope: 'frame',
      nativePlan: {backend: 'rust-native', plan: {nodes: [{op: 'discover', params: {}}]}},
      expected_outputs: [{id: 'instances', type: 'evidence', dataContract: {kind: 'json'}}],
      justification: {tool: {reason: '动态发现 0..N 个独立实例', expectedEvidence: [{kind: 'artifact', type: 'evidence', id: 'instances'}]}},
    },
    {
      id: 'measure_each',
      title: '逐件量测',
      executionScope: 'per-instance',
      forEach: {fromSlot: 'instances', itemsPath: 'items', isolateFailures: true, skipNonEvaluable: true},
      inputs: {instances: {nodeId: 'discover', artifactId: 'instances', dataContract: {kind: 'json'}}},
      nativePlan: {backend: 'rust-native', plan: {nodes: [{op: 'measure', params: {}}]}},
      expected_outputs: [{id: 'per_inst', type: 'evidence', dataContract: {kind: 'json'}}],
      justification: {tool: {reason: '逐实例独立量测并硬隔离故障', expectedEvidence: [{kind: 'artifact', type: 'evidence', id: 'per_inst'}]}},
    },
    {
      id: 'reduce',
      title: '帧级汇总',
      executionScope: 'frame-reduce',
      inputs: {per_inst: {nodeId: 'measure_each', artifactId: 'per_inst', dataContract: {kind: 'json'}}},
      nativePlan: {backend: 'rust-native', plan: {nodes: [{op: 'reduce', params: {}}]}},
      expected_outputs: [{id: 'summary', type: 'evidence', dataContract: {kind: 'json'}}],
      justification: {tool: {reason: '汇总每件独立结果', expectedEvidence: [{kind: 'artifact', type: 'evidence', id: 'summary'}]}},
    },
  ];
  fePlan.operatorGraph.edges = [
    {from: 'discover', to: 'measure_each'},
    {from: 'measure_each', to: 'reduce'},
  ];
  fePlan.metricBindings = [{metric: 'pass', nodeId: 'reduce', path: 'pass'}];
  const validFe = compileWorkpiecePlan(fePlan);
  assert.equal(validFe.ok, true, JSON.stringify(validFe.errors));
  assert.equal(validFe.warnings.some(w => w.code === 'MULTIPLICITY_PREFER_FOREACH'), false);

  // Missing forEach input slot & disabled isolation are rejected
  const badFe = structuredClone(fePlan);
  badFe.operatorGraph.nodes[1].forEach.fromSlot = 'missing_slot';
  badFe.operatorGraph.nodes[1].forEach.isolateFailures = false;
  const badRes = compileWorkpiecePlan(badFe);
  assert.equal(badRes.ok, false);
  assert.ok(badRes.errors.some(e => e.code === 'FOREACH_INPUT_SLOT_MISSING'));
  assert.ok(badRes.errors.some(e => e.code === 'FOREACH_ISOLATION_REQUIRED'));

  // Flowchart layout produces explicit ForEach loop container around per-instance node(s)
  const layout = layoutFlowchart(
    fePlan.operatorGraph.nodes.map(n => ({...n, kind: 'procedure'})),
    fePlan.operatorGraph.edges,
  );
  assert.ok(layout.loopGroup);
  assert.equal(layout.loopGroup.count, 1);

  // 2) Live Python cv-runtime for_each_instance isolates unhandled ZeroDivisionError without tainting siblings
  const pythonBin = path.join(desktop, 'runtime/python/bin/python3');
  if (!fs.existsSync(pythonBin)) return;
  const imgBytes = fs.readFileSync(path.join(desktop, '../research/opencv-traditional-10-2026-10-25/assets/box.png'));
  const pyImg = {id: 'py-fe-img', name: 'box.png', width: 324, height: 223, dataUrl: 'data:image/png;base64,' + imgBytes.toString('base64')};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentcv-foreach-py-'));
  const code = `
items = [
    {'instanceId': 'wp-01', 'val': 10, 'instanceCondition': {'evaluable': True}},
    {'instanceId': 'wp-02', 'val': 0,  'instanceCondition': {'evaluable': True}},
    {'instanceId': 'wp-03', 'val': 20, 'instanceCondition': {'evaluable': True}},
    {'instanceId': 'wp-04', 'val': 30, 'instanceCondition': {'evaluable': False, 'reason': 'CLIPPED_BORDER'}},
]
def handle_one(item):
    return {'score': 100 / item['val']}
batch = for_each_instance(items, handle_one, isolate_failures=True, skip_non_evaluable=True)
result = batch
`;
  fs.writeFileSync(path.join(dir, 'request.json'), JSON.stringify({
    runId: 'py-fe-run',
    title: 'foreach-isolation',
    code,
    images: [pyImg],
    sourceBinding: {images: [{imageId: pyImg.id, width: pyImg.width, height: pyImg.height}]},
    parameters: {},
  }));
  const exec = spawnSync(pythonBin, [path.join(desktop, 'scripts/cv-runtime.py'), '--run', path.join(dir, 'request.json'), dir], {encoding: 'utf8', timeout: 30000});
  assert.equal(exec.status, 0, exec.stderr);
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8'));
  fs.rmSync(dir, {recursive: true, force: true});
  assert.equal(report.status, 'SUCCEEDED', JSON.stringify(report.error));
  assert.equal(report.result.okCount, 2);
  assert.equal(report.result.faultCount, 1);
  assert.equal(report.result.excludedCount, 1);
  assert.equal(report.result.rows.find(r => r.instanceId === 'wp-01').value.score, 10);
  assert.equal(report.result.rows.find(r => r.instanceId === 'wp-02').status, 'FAULT');
  assert.equal(report.result.rows.find(r => r.instanceId === 'wp-02').error.type, 'ZeroDivisionError');
  assert.equal(report.result.rows.find(r => r.instanceId === 'wp-03').value.score, 5);
  assert.equal(report.result.rows.find(r => r.instanceId === 'wp-04').status, 'EXCLUDED');
});

test('flowchart updateLiveState patches node/wire colors and RUNNING state in-place without rebuilding SVG', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<!doctype html><html><body><div id="flow"></div></body></html>');
  const prevDoc = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = prevDoc; window.close(); });

  const nodes = [
    {id: 'scheme::input:image', kind: 'source', title: '待检原图 · a.bmp'},
    {id: 'scheme::rim', schemeNodeId: 'rim', kind: 'procedure', executionScope: 'frame', title: '动态发现'},
    {id: 'scheme::glue', schemeNodeId: 'glue', kind: 'procedure', executionScope: 'per-instance', forEach: {fromSlot: 'frames', itemsPath: 'packages'}, title: '逐件胶点'},
    {id: 'scheme::report', schemeNodeId: 'report', kind: 'procedure', executionScope: 'frame-reduce', title: '汇总'},
    {id: 'scheme::classification', kind: 'decision', title: '分类判定'},
  ];
  const edges = [
    {from: 'scheme::input:image', to: 'scheme::rim'},
    {from: 'scheme::rim', to: 'scheme::glue'},
    {from: 'scheme::glue', to: 'scheme::report'},
    {from: 'scheme::report', to: 'scheme::classification'},
  ];
  const layout = layoutFlowchart(nodes, edges);
  const rows = layout.items.map(({node}) => ({
    id: node.schemeNodeId || node.id,
    title: node.title,
    label: node.title,
    glyph: '○',
    tone: 'muted',
    duration: '',
    hit: '',
    select: () => {},
    enter: () => {},
  }));
  const host = document.getElementById('flow');
  const ctrl = mountFlowchart(host, layout, rows);
  const svgBefore = host.querySelector('svg.v2-flow-svg');
  assert.ok(svgBefore);
  assert.ok(svgBefore.querySelector('.v2-flow-svg-loop-box'));
  assert.ok(svgBefore.querySelector('.v2-flow-svg-loop-badge'));

  const rimEl = rows.find(r => r.id === 'rim').element;
  const glueEl = rows.find(r => r.id === 'glue').element;
  const decEl = rows.find(r => r.id === 'scheme::classification').element;

  // Step 1: rim starts running
  ctrl.updateLiveState({
    phase: 'node-started',
    currentNodeId: 'rim',
    nodeStates: [{nodeId: 'rim', status: 'RUNNING'}, {nodeId: 'glue', status: 'PENDING'}, {nodeId: 'report', status: 'PENDING'}],
  });
  assert.equal(host.querySelector('svg.v2-flow-svg'), svgBefore); // zero SVG rebuild!
  assert.equal(rimEl.getAttribute('data-flow'), 'warn');
  assert.equal(rimEl.classList.contains('is-running'), true);
  assert.equal(glueEl.getAttribute('data-flow'), 'muted');

  // Step 2: rim completes (24.5ms) & glue starts running
  ctrl.updateLiveState({
    phase: 'node-started',
    currentNodeId: 'glue',
    nodeStates: [
      {nodeId: 'rim', status: 'VALID', durationMs: 24.5},
      {nodeId: 'glue', status: 'RUNNING'},
      {nodeId: 'report', status: 'PENDING'},
    ],
  });
  assert.equal(rimEl.getAttribute('data-flow'), 'ok');
  assert.equal(rimEl.classList.contains('is-running'), false);
  assert.match(rimEl.querySelector('.v2-flow-svg-meta').textContent, /24\.5 ms/);
  assert.equal(glueEl.getAttribute('data-flow'), 'warn');
  assert.equal(glueEl.classList.contains('is-running'), true);

  // Step 3: classifying phase lights up decision diamond
  ctrl.updateLiveState({
    phase: 'classifying',
    currentNodeId: null,
    nodeStates: [
      {nodeId: 'rim', status: 'VALID', durationMs: 24.5},
      {nodeId: 'glue', status: 'VALID', durationMs: 61.2},
      {nodeId: 'report', status: 'VALID', durationMs: 18.0},
    ],
  });
  assert.equal(glueEl.getAttribute('data-flow'), 'ok');
  assert.equal(decEl.getAttribute('data-flow'), 'warn');
  assert.equal(decEl.classList.contains('is-running'), true);
});

test('compiler rejects redundant transitive ghost edges, warns on unbacked edges, and flowchart shows semantic data-transfer labels', () => {
  const mkNode = (id, title, outputs, extra = {}) => ({
    id,
    title,
    code: 'set_result({"pass": True})',
    expected_outputs: outputs,
    justification: {
      tool: {reason: 'real step', expectedEvidence: [{kind: 'artifact', type: outputs[0].type, id: outputs[0].id}]},
      parameters: [],
      boundaries: [{condition: 'valid', check: {kind: 'artifact', type: outputs[0].type, id: outputs[0].id}, onFailure: 'UNKNOWN'}],
    },
    ...extra,
  });
  const baseDiamond = (edges, nodeOverrides = {}) => ({
    id: 'diamond-edge-lint-qa',
    title: 'Diamond Edge Lint QA',
    execution: {
      unit: 'workpiece',
      dataContracts: 'required',
      inputSlots: [{id: 'image', required: true}],
      timingRequirement: {maxUnitMs: 250, provenance: {type: 'human', status: 'confirmed', ref: 'qa'}},
    },
    operatorGraph: {
      nodes: [
        mkNode('prep', '共用图像预处理与主工件定位', [
          {id: 'shared_gray', type: 'image', role: 'intermediate', dataContract: {kind: 'image', coordinates: {frame: {kind: 'input', slot: 'image'}, unit: 'px'}}},
          {id: 'shared_data', type: 'evidence', role: 'intermediate', dataContract: {kind: 'json'}},
        ]),
        mkNode('objects', '歪斜与盖板底座包含分析', [
          {id: 'geometry_data', type: 'evidence', role: 'result', dataContract: {kind: 'json'}},
        ], {
          inputs: {
            shared_gray: {nodeId: 'prep', artifactId: 'shared_gray', dataContract: {kind: 'image', coordinates: {frame: {kind: 'input', slot: 'image'}, unit: 'px'}}},
            shared_data: {nodeId: 'prep', artifactId: 'shared_data', dataContract: {kind: 'json'}},
          },
          ...(nodeOverrides.objects || {}),
        }),
        mkNode('unweld', '动态焊缝环带未焊检测', [
          {id: 'unweld_overlay', type: 'image', role: 'result', dataContract: {kind: 'image', coordinates: {frame: {kind: 'input', slot: 'image'}, unit: 'px'}}},
        ], {
          inputs: {
            shared_gray: {nodeId: 'prep', artifactId: 'shared_gray', dataContract: {kind: 'image', coordinates: {frame: {kind: 'input', slot: 'image'}, unit: 'px'}}},
            lid_geometry: {nodeId: 'objects', artifactId: 'geometry_data', dataContract: {kind: 'json'}},
          },
          ...(nodeOverrides.unweld || {}),
        }),
      ],
      edges,
    },
    metricBindings: [{metric: 'pass', nodeId: 'unweld', path: 'pass'}],
    classificationSpec: {
      schema: 'agentcv-classification-spec-1',
      id: 'diamond-cls',
      provenance: [{type: 'human', status: 'confirmed', ref: 'qa'}],
      categories: [
        {id: 'GOOD', label: '正常', quality: 'good', evidence: [{nodeId: 'unweld', artifactId: 'unweld_overlay', label: '焊缝'}]},
        {id: 'UNKNOWN', label: '未知', quality: 'undetermined', evidence: [{nodeId: 'unweld', artifactId: 'unweld_overlay', label: '未知'}]},
      ],
      metrics: [{id: 'pass', type: 'boolean'}],
      rules: [{id: 'ok', categoryId: 'GOOD', when: {metric: 'pass', equals: true}, evidence: [{nodeId: 'unweld', artifactId: 'unweld_overlay', label: '合格'}]}],
      coverage: {policy: 'fallback', fallbackCategoryId: 'UNKNOWN'},
      missing: {MISSING: 'UNKNOWN', NOT_FOUND: 'UNKNOWN', SKIPPED: 'UNKNOWN'},
      conflicts: {mode: 'priority', priority: ['ok']},
      aggregation: {mode: 'priority', priority: ['UNKNOWN', 'GOOD']},
      fault: {exit: 'FAULT'},
    },
  });

  // 1) Legitimate diamond DAG (each edge carries distinct real inputs) -> compiles cleanly with zero edge lint issues
  const validPlan = compileWorkpiecePlan(baseDiamond([
    {from: 'prep', to: 'objects'},
    {from: 'prep', to: 'unweld'},
    {from: 'objects', to: 'unweld'},
  ]));
  assert.equal(validPlan.ok, true, JSON.stringify(validPlan.errors));
  assert.equal(validPlan.warnings.filter(w => /EDGE/.test(w.code)).length, 0);

  // 2) Redundant transitive ghost edge: prep -> objects -> unweld + unbacked prep -> unweld -> REJECTED!
  const ghostTransitive = compileWorkpiecePlan(baseDiamond(
    [
      {from: 'prep', to: 'objects'},
      {from: 'prep', to: 'unweld'},
      {from: 'objects', to: 'unweld'},
    ],
    {
      unweld: {
        inputs: {
          lid_geometry: {nodeId: 'objects', artifactId: 'geometry_data', dataContract: {kind: 'json'}},
        },
      },
    },
  ));
  assert.equal(ghostTransitive.ok, false);
  assert.ok(ghostTransitive.errors.some(e => e.code === 'REDUNDANT_TRANSITIVE_EDGE' && e.path === 'operatorGraph.edges.1'));

  // 3) Direct unbacked edge (no alternate path, no inputs/when/prerequisites) -> emits UNBACKED_DEPENDENCY_EDGE warning
  const unbackedDirect = compileWorkpiecePlan(baseDiamond(
    [
      {from: 'prep', to: 'objects'},
      {from: 'objects', to: 'unweld'},
    ],
    {
      unweld: {inputs: {}},
    },
  ));
  assert.equal(unbackedDirect.ok, true, JSON.stringify(unbackedDirect.errors));
  assert.ok(unbackedDirect.warnings.some(w => w.code === 'UNBACKED_DEPENDENCY_EDGE' && w.path === 'operatorGraph.edges.1'));

  // 4) Flowchart edge labels reflect real transferred data instead of blanket "共享定位" / "前提"
  const layout = layoutFlowchart(
    [
      {id: 'prep', kind: 'procedure', title: '共用图像预处理与主工件定位'},
      {id: 'objects', kind: 'procedure', title: '歪斜与盖板底座包含分析'},
      {id: 'unweld', kind: 'procedure', title: '动态焊缝环带未焊检测'},
    ],
    [
      {from: 'prep', to: 'objects', label: 'shared_data ← shared_data、shared_gray ← shared_gray'},
      {from: 'prep', to: 'unweld', label: 'shared_gray ← shared_gray'},
      {from: 'objects', to: 'unweld', label: 'lid_geometry ← geometry_data'},
    ],
  );
  const labelOf = (a, b) => layout.wires.find(w => w.from.node.id === a && w.to.node.id === b)?.label;
  assert.equal(labelOf('prep', 'objects'), '灰度图·定位');
  assert.equal(labelOf('prep', 'unweld'), '灰度图');
  assert.equal(labelOf('objects', 'unweld'), '盖板几何');
});
