import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {compileFactoryBundle, lintFactoryBundle, sanitizeFieldDescription, findStudioJargonInDescription, FACTORY_BUNDLE_SCHEMA} from '../src/factory/bundle-contract.js';
import {compileWorkpiecePlan} from '../src/workpiece-plan.js';
import {evaluateSample, runWhatIfReplay, buildTelemetryRows, applyParamOverridesToScheme, computeParamOverridesKey} from '../src/factory/evaluation-engine.js';
import {computeSpcMetrics, runMsaStudy, evaluateReleaseGate, buildSpcChartSvg} from '../src/factory/quality-engine.js';
import {FactoryRuntimeHmi} from '../src/factory/runtime-hmi.js';
import {WysiwygCanvas} from '../src/factory/wysiwyg-canvas.js';
import {resultGeometryPoints} from '../src/result-geometry.js';
import {structuredOverlay} from '../src/v2/structured-overlay.js';
import {buildParameterGuide, resolveParameterGuide} from '../src/factory/parameter-guide.js';
import {parsePlcPointTableCsv, createDemoIntegratedStationSpec, lintMachineSpec} from '../src/factory/machine-spec.js';

const padcQaProject = process.env.AGENTCV_PADC_QA_PROJECT;
const padcQaNative = process.env.AGENTCV_PADC_QA_NATIVE;

test('template canvas wheel zoom and fit restore the same view at 2× pixel density', t => {
  const require = createRequire(import.meta.url);
  const {JSDOM} = require('../../qa/node_modules/jsdom');
  const {createCanvas} = require('../../qa/node_modules/@napi-rs/canvas');
  const {window} = new JSDOM();
  const canvas = createCanvas(640, 480);
  const ctx = canvas.getContext('2d');
  const source = createCanvas(200, 120);
  const sourceCtx = source.getContext('2d');
  sourceCtx.fillStyle = '#fff';
  sourceCtx.fillRect(0, 0, 200, 120);
  const saved = new Map(['document', 'devicePixelRatio'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, 'document', {configurable: true, value: window.document});
  Object.defineProperty(globalThis, 'devicePixelRatio', {configurable: true, value: 2});
  const view = new WysiwygCanvas();
  t.after(() => {
    view.destroy();
    window.close();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  view.root.getBoundingClientRect = () => ({width: 320, height: 240});
  view.canvas.getBoundingClientRect = () => ({left: 0, top: 0});
  view.canvas.getContext = () => ctx;
  const sample = {id: 'image', width: 200, height: 120, imageUrl: null,
    stepEvidence: {measure: {imageId: 'image', runId: 'run', status: 'SUCCEEDED'}}};
  view.image = source;
  for (const measurementEvidence of [{
    imageId: 'image', runId: 'run', nodeId: 'measure', objectId: 'part', targetId: 'a', metricId: 'length',
    coordinateSpace: 'original-image-pixels', kind: 'segment', value: 20, unit: 'px',
    geometry: {points: [{x: 90, y: 60}, {x: 110, y: 60}]},
  }, undefined]) {
    view.setData({sample, selectedCheckId: 'length', evaluation: {checkResults: [{
      checkId: 'length', check: {nodeId: 'measure', unit: 'px', measurementMetricId: 'length', measurementGeometry: 'segment'},
      instances: [{instanceId: 'a', objectId: 'part', targetId: 'a', value: 20, status: 'PASS', measurementEvidence}],
    }]}});
    view.image = source;
    view.fit();
    const initialCamera = {...view.camera};
    const pixels = () => ctx.getImageData(0, 0, 640, 480).data;
    const fitted = pixels();
    const wheel = deltaY => view.canvas.dispatchEvent(new window.WheelEvent('wheel', {clientX: 140, clientY: 120, deltaY}));
    for (let i = 0; i < 3; i++) wheel(-100);
    assert.ok(view.camera.scale > initialCamera.scale);
    assert.notDeepEqual(pixels(), fitted);
    for (let i = 0; i < 2; i++) wheel(100);
    view.canvas.dispatchEvent(new window.MouseEvent('dblclick'));
    assert.deepEqual(view.camera, initialCamera);
    assert.equal(ctx.getTransform().a, 1);
    assert.deepEqual(pixels(), fitted);
  }
});

test('real padC archive preserves left evidence and static parameter guides (optional native rerun)', {
  skip: !padcQaProject,
}, t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<div id=mount></div>');
  const previous = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = previous; window.close(); });
  const project = JSON.parse(fs.readFileSync(path.join(padcQaProject, 'manifest.agentcv.json'))).project;
  const native = padcQaNative ? JSON.parse(fs.readFileSync(padcQaNative)) : null;
  const original = project.images[0].dataURL;
  const imageUrl = 'data:' + original.mime + ';base64,' + fs.readFileSync(path.join(padcQaProject, original.$asset)).toString('base64');
  const mount = document.getElementById('mount');
  window.HTMLCanvasElement.prototype.getContext = () => null;
  if (native) assert.ok(native.runs.every(run => run.status === 'SUCCEEDED'));
  const rerun = native && {...project, algorithmRuns: native.runs, datasetExecutions: [{
    id: native.executionId, units: [{imageIds: [project.activeId], runIds: native.runs.map(run => run.runId)}],
  }]};
  const click = selector => {
    const target = mount.querySelector(selector);
    assert.ok(target, selector);
    target.click();
  };
  const selectCheck = id => click(`[data-check-id=${id}] .fh-check-head`);
  const evidence = () => mount.querySelector('.fh-step-evidence');
  for (const [data, glueRunId] of [[project, 'py-fe-glue-real'], ...(native ? [[rerun, native.runs.find(run => run.schemeNodeId === 'glue').runId]] : [])]) {
    const bundle = compileFactoryBundle(data, {imageResolver: () => imageUrl});
    assert.deepEqual(bundle.contracts.lintIssues.filter(i => i.severity === 'error'), []);
    const sample = bundle.goldenSamples[0];
    const hmi = new FactoryRuntimeHmi(mount, {bundle, initialTab: 'setup'});
    try {
      const template = mount.querySelector('.fh-tpl-select');
      template.value = 'crystal-01';
      template.dispatchEvent(new window.Event('change'));
      selectCheck('chk_glue_radius');
      click('[data-instance-id=crystal-01_pada]');
      click('.fh-toggle-pill');
      assert.equal(evidence().dataset.imageId, sample.id);
      assert.equal(evidence().dataset.runId, glueRunId);
      const guide = () => mount.querySelector('.fh-parameter-guide');
      assert.equal(guide().open, false);
      guide().querySelector('summary').click();
      assert.equal(guide().open, true);
      const illustration = guide().innerHTML;
      assert.match(illustration, /R = √/);
      assert.match(illustration, /源轮廓/);
      assert.equal(evidence().querySelector('svg, image'), null);
      const overlays = () => hmi.canvasSetup._matchingOverlays(hmi.selectedCheckId, hmi.selectedInstanceId, hmi.selectedWorkpieceId);
      const readCircle = () => {
        const circle = overlays().find(o => o.type === 'circle');
        assert.ok(circle);
        return [circle.geometry.center.x, circle.geometry.center.y, circle.geometry.radius];
      };
      assert.deepEqual(readCircle(), [638.21, 1045.21, 37.72]);
      const dots = data.algorithmRuns.find(run => run.runId === glueRunId).artifacts.find(a => a.id === 'dots').data;
      const dot = dots.rows.find(row => row.instanceId === 'crystal-01' && row.pad === 'padA');
      assert.deepEqual(overlays().find(o => o.role === 'source').geometry.points, dot.outline_xy.map(([x,y]) => ({x,y})));
      assert.equal(overlays().length, 3);
      assert.match(evidence().textContent, /75\.44 μm.*92.*PASS/);
      // Visible shop-floor summary uses plain Chinese and hides internal runId / raw filenames / geometry jargon inside collapsed details
      const visibleSummary = evidence().querySelector('.fh-evidence-summary').textContent;
      assert.match(visibleSummary, /padA.*75\.44 μm.*合格/);
      assert.doesNotMatch(visibleSummary, /py-fe-glue-real|步骤\s+glue|基准拟合直边|法向量测线|PASS/);
      assert.equal(evidence().querySelector('.fh-diag-details').open, false);
      click('.fh-stepper:last-child .fh-stepper-val-btn');
      for (const key of ['7', '5', '确认']) click(`.fh-kp-key[data-key="${key}"]`);
      assert.match(evidence().textContent, /75\.44 μm.*75.*NG/);
      assert.deepEqual(readCircle(), [638.21, 1045.21, 37.72]);
      assert.equal(guide().innerHTML, illustration);
      assert.equal(guide().open, true);
      click('.fh-stepper:last-child .fh-stepper-val-btn');
      for (const key of ['9', '2', '确认']) click(`.fh-kp-key[data-key="${key}"]`);
      assert.match(evidence().textContent, /75\.44 μm.*92.*PASS/);
      click('[data-instance-id=crystal-01_padb]');
      assert.notDeepEqual(readCircle(), [638.21, 1045.21, 37.72]);
      assert.equal(guide().innerHTML, illustration);
      assert.equal(guide().open, true);
      assert.match(evidence().textContent, /80\.27 μm/);
      click('.fh-detail-back');
      selectCheck('chk_padc_normal');
      assert.match(evidence().textContent, /79\.3 μm.*法向量测线/);
      assert.equal(guide().open, false);
      assert.match(guide().innerHTML, /基准直边/);
      assert.doesNotMatch(guide().innerHTML, /R = √/);
      assert.deepEqual(overlays().find(o => o.role === 'measurement').geometry.points, [{x: 570.4, y: 1428.9}, {x: 575.31, y: 1468.24}]);
      click('.fh-detail-back');
      selectCheck('chk_glue_radius');
      assert.equal(guide().open, true);
      guide().querySelector('summary').dispatchEvent(new window.KeyboardEvent('keydown', {key: ' ', bubbles: true, cancelable: true}));
      assert.equal(guide().open, false);
      guide().querySelector('summary').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
      assert.equal(guide().open, true);
      const workpiece = mount.querySelector('.fh-tpl-select');
      const another = [...workpiece.options].find(option => option.value !== workpiece.value);
      assert.ok(another);
      workpiece.value = another.value;
      workpiece.dispatchEvent(new window.Event('change'));
      assert.equal(guide().innerHTML, illustration);
      assert.equal(guide().open, true);
      assert.notDeepEqual(readCircle(), [638.21, 1045.21, 37.72]);
      // The existing replay pool explicitly marks derived images; their identities
      // must still fail evidence binding while the definition guide stays fixed.
      hmi.sampleIdx = 1;
      hmi.render();
      assert.equal(guide().innerHTML, illustration);
      assert.equal(guide().open, true);
      assert.equal(overlays().length, 0);
      assert.match(evidence().textContent, /缺少当前目标的可校验量测证据/);

    } finally { hmi.destroy(); }
  }
});

test('guide exports fixed L1 figures and authored group content; unknown legacy definitions have no invented diagram', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<main></main>');
  t.after(() => window.close());
  const sha = 'a'.repeat(64);
  const documentation = `定位只筛选灰度亮框，非模板相关性。\n\n![固定定义图](agentcv-figure:${sha})\n\n` + '```svg\n<svg xmlns="http://www.w3.org/2000/svg"><text>定位阈值 T</text></svg>\n```';
  const bundle = compileFactoryBundle({images: [{id: 'i'}], resourceAssets: [{sha256: sha, dataURL: 'data:image/png;base64,AA=='}],
    purposeScheme: {operatorGraph: {nodes: [{id: 'locate', documentation, params: {rim_gray_level: 150}}], edges: []}},
  });
  const restored = JSON.parse(JSON.stringify(bundle));
  const check = {id: 'gate', nodeId: 'locate', tunableParamPaths: ['locate.rim_gray_level']};
  const states = new Map();
  const guide = buildParameterGuide(restored, check, states, window.document);
  window.document.querySelector('main').append(guide);
  assert.equal(guide.open, false);
  assert.match(guide.textContent, /灰度亮框/);
  assert.doesNotMatch(guide.textContent, /ZNCC/);
  assert.equal(guide.querySelector('img').src, 'data:image/png;base64,AA==');
  assert.match(guide.querySelector('iframe').srcdoc, /定位阈值 T/);
  assert.equal(guide.querySelector('iframe').getAttribute('sandbox'), '');
  guide.querySelector('summary').click();
  assert.equal(buildParameterGuide(restored, check, states, window.document).open, true);
  assert.equal(resolveParameterGuide({contracts: {}}, {id: 'unknown', nodeId: 'unknown'}), null);
  assert.equal(buildParameterGuide({contracts: {}}, {id: 'unknown'}, states, window.document), null);
  const known = resolveParameterGuide({contracts: {}}, {id: 'radius', measurementGeometry: 'area-equivalent-circle'});
  assert.match(known.drawing, /R = √/);
});

test('malformed optional guides cannot prevent template opening or leak parameters from another node', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<main></main>');
  const previous = globalThis.document;
  globalThis.document = window.document;
  window.HTMLCanvasElement.prototype.getContext = () => null;
  t.after(() => { globalThis.document = previous; window.close(); });
  for (const invalid of [null, 7, false, [], {}, {documentation: 7}, {documentation: {}}, {documentation: []}]) {
    const bundle = compileFactoryBundle({images: [{id: 'i'}], resourceAssets: [{sha256: 'a'.repeat(64), dataURL: 'data:image/png;base64,AA=='}],
      purposeScheme: {operatorGraph: {nodes: [{id: 'n', documentation: 42, parameterGuide: invalid}], edges: []}},
      algorithmRuns: [{runId: 'r', schemeNodeId: 'n', imageId: 'i', status: 'SUCCEEDED', result: {
        checkDefs: [{id: 'unknown', nodeId: 'n', parameterGuide: invalid}], valuesByCheck: {unknown: [{instanceId: 'a', value: 2}]},
      }}],
    });
    const hmi = new FactoryRuntimeHmi(document.querySelector('main'), {bundle, initialTab: 'setup'});
    try {
      document.querySelector('[data-check-id=unknown] .fh-check-head').click();
      assert.ok(document.querySelector('.fh-check-body'));
      assert.equal(document.querySelector('.fh-parameter-guide'), null);
    } finally { hmi.destroy(); }
    const legacy = {pipeline: {nodes: [{id: 'n', documentation: invalid, parameterGuide: invalid}]}, contracts: {tunableParams: []}};
    assert.equal(resolveParameterGuide(legacy, {id: 'c', nodeId: 'n', measurementGeometry: 'constructor', parameterGuide: invalid}), null);
  }
  const good = {nodeId: 'n', paramPath: 'shared.threshold', label: '本组'};
  const bundle = {pipeline: {nodes: [{id: 'n', parameterGuide: {documentation: '本组定位定义'}}]}, contracts: {
    tunableParams: [good, {...good, nodeId: 'other', label: '其他组'}],
  }};
  const guide = resolveParameterGuide(bundle, {id: 'c', nodeId: 'n', parameterGuide: {documentation: 42}, tunableParamPaths: ['shared.threshold']});
  assert.equal(guide.documentation, '本组定位定义');
  assert.deepEqual(guide.parameters, [good]);
});

test('generic result geometry supports rectangles, measured segments and positive circles', () => {
  assert.equal(resultGeometryPoints({x: 10, y: 20, width: 30, height: 40}).length, 5);
  assert.equal(structuredOverlay({structuredLayers: [{objects: [{id: 'locator', geometry: {from: {x: 1, y: 2}, to: {x: 3, y: 4}}}]}]}).items[0].points.length, 2);
  assert.equal(resultGeometryPoints({center: {x: 1, y: 2}, radius: -1}).length, 0);
});

test('declared measurement evidence rejects foreign runs, images, targets and partial geometry', () => {
  const identity = {imageId: 'one', runId: 'current', nodeId: 'measure', objectId: 'part', targetId: 'a', metricId: 'radius'};
  const valid = {...identity, kind: 'area-equivalent-circle', unit: 'px', value: 2,
    coordinateSpace: 'original-image-pixels', geometry: {center: {x: 10, y: 10}, radius: 2},
    sourceGeometry: {points: [{x: 10 - Math.PI, y: 8}, {x: 10 + Math.PI, y: 8}, {x: 10 + Math.PI, y: 10}, {x: 10 - Math.PI, y: 10}]}};
  const make = measurement => {
    const checkDefs = [{id: 'size', nodeId: 'measure', measurementMetricId: 'radius', measurementGeometry: 'area-equivalent-circle', unit: 'px', lsl: 1, usl: 3}];
    const valuesByCheck = {size: [{instanceId: 'target', objectId: 'part', targetId: 'a', value: 2, status: 'MEASURED', overlayId: 'outline'}]};
    return compileFactoryBundle({activeId: 'one', images: [{id: 'one'}, {id: 'two'}], purposeScheme: {
      operatorGraph: {nodes: [{id: 'measure'}], edges: []},
    }, algorithmRuns: [{runId: 'current', schemeNodeId: 'measure', status: 'SUCCEEDED', sourceBinding: {images: [{imageId: 'one'}]},
      result: {checkDefs, valuesByCheck, measurementEvidence: [measurement]}, structuredLayers: [{imageId: 'one',
        objects: [{id: 'outline', instanceId: 'part', checkId: 'size', type: 'polyline', geometry: valid.sourceGeometry}]}]}]});
  };
  const bundle = make(valid);
  assert.ok(!bundle.contracts.lintIssues.some(i => i.code.startsWith('MEASUREMENT_')));
  assert.equal(bundle.goldenSamples[0].valuesByCheck.size[0].measurementEvidence.runId, 'current');
  for (const patch of [{runId: 'old'}, {imageId: 'two'}, {objectId: 'neighbor'}, {targetId: 'b'}, {metricId: 'width'},
    {sourceGeometry: null}, {geometry: valid.sourceGeometry}, {geometry: {...valid.geometry, radius: 4}}]) {
    const invalid = make({...valid, ...patch});
    assert.ok(invalid.contracts.lintIssues.some(i => i.code === 'MEASUREMENT_EVIDENCE_INVALID'), JSON.stringify(patch));
    assert.equal(evaluateSample(invalid, invalid.goldenSamples[0]).checkResults.find(r => r.checkId === 'size').instances[0].status, 'MONITOR');
  }
});

test('latest partial execution cannot borrow previous step geometry or values', () => {
  const project = padcProjectFixture();
  project.algorithmRuns[0].runId = 'old-report';
  project.algorithmRuns[0].imageId = 'img-1';
  project.datasetExecutions = [
    {units: [{imageIds: ['img-1'], runIds: ['old-report']}]},
    {units: [{imageIds: ['img-1'], runIds: [], nodeStates: [{nodeId: 'report', status: 'FAULT'}]}]},
  ];
  const sample = compileFactoryBundle(project).goldenSamples[0];
  assert.equal(sample.overlays.length, 0);
  assert.deepEqual(sample.stepEvidence, {});
});

test('producer-defined non-glue check carries exact same-run values and explicit overlay IDs', () => {
  const bundle = compileFactoryBundle({activeId: 'a', images: [{id: 'a', width: 100, height: 100}],
    purposeScheme: {operatorGraph: {nodes: [{id: 'edge'}], edges: []}},
    algorithmRuns: [{runId: 'edge-run', imageId: 'a', schemeNodeId: 'edge', status: 'SUCCEEDED',
      result: {checkDefs: [{id: 'width', nodeId: 'edge', unit: 'px'}],
        valuesByCheck: {width: [{instanceId: 'part', label: '边缘宽度', value: 17, overlayId: 'actual-edge', status: 'MEASURED'}]}},
      structuredLayers: [{imageId: 'a', objects: [{id: 'actual-edge', geometry: {from: {x: 2, y: 3}, to: {x: 19, y: 3}}}]}]}]});
  const sample = bundle.goldenSamples[0];
  assert.equal(sample.valuesByCheck.width[0].value, 17);
  assert.equal(sample.overlays.find(o => o.id === 'actual-edge').checkId, 'width');
  assert.equal(sample.stepEvidence.edge.runId, 'edge-run');
});

function padcProjectFixture() {
  return {
    name: 'padC · 晶振离线测量',
    activeId: 'img-1',
    images: [{id: 'img-1', name: 'sample.bmp', width: 2448, height: 2048, dataURL: 'data:image/png;base64,AA=='}],
    purposeScheme: {
      operatorGraph: {
        nodes: [
          {id: 'rim', title: '定位三颗晶振与 Kovar 内缘', params: {rim_gray_level: 150}},
          {id: 'glue', title: '测量 padA / padB 胶点', params: {}},
          {id: 'padc', title: '测量 padC 到相邻下内缘', params: {min_ridge_contrast: 1.5}},
          {id: 'report', title: '汇总逐颗量测与原图叠层', params: {}},
        ],
        edges: [
          {from: 'rim', to: 'glue'},
          {from: 'rim', to: 'padc'},
          {from: 'rim', to: 'report'},
          {from: 'glue', to: 'report'},
          {from: 'padc', to: 'report'},
        ],
      },
    },
    understanding: {
      schema: 'agentcv-project-understanding-1',
      revision: 1,
      current: {
        revision: 1,
        content: {
          goal: '以 2 μm/px 标定离线量测三颗晶振胶点与 padC 枕座。',
          sources: [{id: 's1', kind: 'human', ref: '标定说明', text: '2 μm/px'}],
          objects: [{id: 'obj_kovar_frame', name: 'Kovar 金属框', description: '亮框内缘基准', state: 'known', sourceIds: ['s1']}],
          relations: [],
          quantities: [
            {id: 'qty_glue_center_to_top', name: '胶点至上内缘垂距', description: '质心至上内缘', state: 'known', sourceIds: ['s1'], subjectIds: ['obj_kovar_frame'], unit: 'μm'},
            {id: 'qty_glue_center_to_side', name: '胶点至同侧内缘垂距', description: '质心至侧内缘', state: 'known', sourceIds: ['s1'], subjectIds: ['obj_kovar_frame'], unit: 'μm'},
            {id: 'qty_glue_equiv_radius', name: '胶点等效半径', description: '胶点半径', state: 'known', sourceIds: ['s1'], subjectIds: ['obj_kovar_frame'], unit: 'μm'},
            {id: 'qty_padc_normal_distance', name: 'padC 法向距', description: '枕座至下内缘', state: 'known', sourceIds: ['s1'], subjectIds: ['obj_kovar_frame'], unit: 'μm'},
          ],
          defects: [],
          conditions: [{id: 'c1', name: '单幅视野三颗晶振', description: '固定三颗', state: 'known', sourceIds: ['s1'], requiredForAcceptance: true}],
          nuisanceFactors: [{id: 'n1', name: '腔内亮斑反光', description: '非缺陷波动', state: 'known', sourceIds: ['s1']}],
          questions: [],
        },
      },
      pending: null,
      history: [],
      observations: [],
      reviews: [],
    },
    algorithmRuns: [{
      schemeNodeId: 'report',
      durationMs: 38,
      result: {
        complete: true,
        measurements: [
          {position: 'left', pad: 'padA', side: 'right', radius_px: 37.7, center_to_top_px: 76.6, center_to_side_px: 77.2, center_xy: [638, 1045]},
          {position: 'right', pad: 'padA', side: 'right', radius_px: 40.4, center_to_top_px: 77.2, center_to_side_px: 82.0, center_xy: [2206, 839]},
          {position: 'left', pad: 'padC', normal_distance_px: 38.0, source: 'mark_2'},
          {position: 'right', pad: 'padC', normal_distance_px: 34.1, source: 'estimated_dark_ridge'},
        ],
      },
      structuredLayers: [{
        id: 'layer-1',
        objects: [
          {id: 'left_rim', type: 'polyline', label: 'left Kovar', geometry: {points: [{x: 400, y: 900}, {x: 700, y: 900}, {x: 700, y: 1200}]}},
          {id: 'right_rim', type: 'polyline', label: 'right Kovar', geometry: {points: [{x: 1900, y: 700}, {x: 2300, y: 700}, {x: 2300, y: 1000}]}},
          {id: 'right_padA', type: 'polyline', label: 'padA', geometry: {points: [{x: 2170, y: 800}, {x: 2240, y: 800}, {x: 2240, y: 880}]}},
          {id: 'right_padA_center_right', type: 'measurement', label: 'padA side', geometry: {points: [{x: 2206, y: 839}, {x: 2288, y: 839}], value: 82.0, unit: 'px'}},
          {id: 'right_normal', type: 'measurement', label: 'padC gap', geometry: {points: [{x: 2100, y: 1120}, {x: 2100, y: 1154}], value: 34.1, unit: 'px'}},
        ],
      }],
    }],
  };
}

test('compileFactoryBundle auto-maps calibration, checks, tunables, alarms, and anchored overlays', () => {
  const bundle = compileFactoryBundle(padcProjectFixture(), {version: '1.2.0'});
  assert.equal(bundle.schema, FACTORY_BUNDLE_SCHEMA);
  assert.equal(bundle.manifest.calibration.factor, 2);
  assert.equal(bundle.manifest.calibration.unit, 'μm');
  assert.equal(bundle.contracts.output.faultNeverMapsToNg, true);
  assert.ok(bundle.contracts.output.checks.some(c => c.id === 'gate_rim' && c.kind === 'gate'));
  assert.ok(bundle.contracts.output.checks.some(c => c.id === 'chk_glue_side' && c.displayKind === 'linear'));
  assert.ok(bundle.contracts.output.checks.some(c => c.id === 'chk_glue_radius' && c.displayKind === 'scalar' && c.specEnabled === false));
  assert.ok(bundle.contracts.tunableParams.some(t => t.paramPath === 'rim.rim_gray_level' && t.defaultValue === 150));
  assert.ok(bundle.contracts.alarmCatalog.some(a => a.code === 'V-STOP-003' && a.probableCauses.some(s => s.includes('腔内亮斑反光'))));
  assert.equal(bundle.goldenSamples.length, 1);
  const sideOv = bundle.goldenSamples[0].overlays.find(o => o.id === 'right_padA_center_right');
  assert.equal(sideOv.checkId, 'chk_glue_side');
  assert.equal(sideOv.role, 'measurement');
});

test('6-state evaluator isolates FAULT from NG, blocks downstream checks without fake 0s, and runs What-If replay', () => {
  const bundle = compileFactoryBundle(padcProjectFixture());
  const sample = bundle.goldenSamples[0];

  // 1. Normal: PASS + MONITOR -> OK
  const ok = evaluateSample(bundle, sample);
  assert.equal(ok.outcome, 'OK');
  assert.equal(ok.checkResults.find(r => r.checkId === 'chk_glue_radius').status, 'MONITOR');
  assert.equal(ok.checkResults.find(r => r.checkId === 'chk_glue_side').worstInstance.value, 164);

  // 2. Tight tolerance -> NG with positive delta on worst instance (right crystal)
  const ng = evaluateSample(bundle, sample, {tolerances: {chk_glue_side: {specEnabled: true, lsl: 140, usl: 160}}});
  assert.equal(ng.outcome, 'NG');
  const sideRes = ng.checkResults.find(r => r.checkId === 'chk_glue_side');
  assert.equal(sideRes.status, 'NG');
  assert.equal(sideRes.worstInstance.delta, 4);

  // 3. Upstream gate fails -> outcome FAULT (never NG), ALL downstream checks BLOCKED_UPSTREAM with value === null
  const blocked = evaluateSample(bundle, sample, {faultSimulation: 'upstream_gate_fail'});
  assert.equal(blocked.outcome, 'FAULT');
  assert.equal(blocked.faultCode, 'V-STOP-003');
  for (const r of blocked.checkResults.filter(c => c.check.kind !== 'gate')) {
    assert.equal(r.status, 'BLOCKED_UPSTREAM');
    assert.equal(r.blockedBy.nodeId, 'rim');
    for (const inst of r.instances) assert.equal(inst.value, null);
  }

  // 4. Feature not found -> NOT_FOUND with search evidence, sibling checks remain PASS
  const nf = evaluateSample(bundle, sample, {faultSimulation: 'padc_not_found'});
  assert.equal(nf.outcome, 'NG');
  assert.equal(nf.checkResults.find(r => r.checkId === 'chk_padc_normal').status, 'NOT_FOUND');
  assert.equal(nf.checkResults.find(r => r.checkId === 'chk_glue_top').status, 'PASS');

  // 5. Compute timeout -> FAULT (V-STOP-005)
  const fault = evaluateSample(bundle, sample, {faultSimulation: 'compute_timeout'});
  assert.equal(fault.outcome, 'FAULT');
  assert.equal(fault.faultCode, 'V-STOP-005');

  // 6. What-If replay detects OK->NG transition cleanly & emits standard MES telemetry
  const replay = runWhatIfReplay(bundle, [sample], {}, {tolerances: {chk_glue_side: {specEnabled: true, lsl: 140, usl: 160}}});
  assert.equal(replay.matrix.okToNg, 1);
  assert.equal(replay.diffs.length, 1);

  const telemetry = buildTelemetryRows(bundle, {stationId: 'VISION-02'}, ng, sample);
  assert.equal(telemetry.eventRow.station_id, 'VISION-02');
  assert.equal(telemetry.eventRow.outcome, 'NG');
  assert.ok(telemetry.measurementRows.some(m => m.check_id === 'chk_glue_side' && m.status === 'NG'));
});

test('FactoryRuntimeHmi renders WYSIWYG touchscreen config, blocked-upstream jump, replay matrix, and living manual', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<!doctype html><html><body><div id="mount"></div></body></html>');
  const prevDoc = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = prevDoc; window.close(); });

  const bundle = compileFactoryBundle(padcProjectFixture());
  const mount = document.getElementById('mount');
  const hmi = new FactoryRuntimeHmi(mount, {bundle});
  t.after(() => hmi.destroy());

  // Global topbar stays pure navigation + passive state badge: zero operational buttons duplicated across tabs
  const topbar = mount.querySelector('.fh-topbar');
  assert.equal(topbar.querySelector('.fh-role-pill'), null);
  assert.equal(topbar.querySelector('.fh-reset-alarm-btn'), null);
  assert.equal(topbar.querySelector('.fh-lot-pill'), null);
  assert.equal(topbar.querySelector('.fh-save-pill'), null);
  assert.ok(topbar.querySelector('.fh-state-badge'));

  // Starts on clean 3-meter walk-by Main Monitor: beacon + 4 KPIs + NG Pareto + single-owner LOT/State/Fault Reset
  const monPane = mount.querySelector('.fh-pane-monitor');
  assert.equal(monPane.hidden, false);
  assert.ok(monPane.querySelector('.fh-beacon-big'));
  assert.equal(monPane.querySelectorAll('.fh-kpi-card').length, 4);
  assert.match(monPane.textContent, /不良率/);
  assert.ok(monPane.querySelector('.fh-ng-pareto'));
  assert.ok(monPane.querySelector('.fh-lot-pill'));
  assert.ok(monPane.querySelector('.fh-state-pill'));
  assert.ok(monPane.querySelector('.fh-reset-alarm-btn'));
  assert.equal(monPane.querySelector('.fh-flow-diagram'), null);
  assert.equal(monPane.querySelector('.fh-check-card'), null);

  // Switch to WYSIWYG Setup tab: top area stays strictly clean (no fault simulation bar, no flowchart strip, no production controls)
  mount.querySelector('.fh-tab[data-tab="setup"]').click();
  assert.equal(mount.querySelector('.fh-pane-setup').hidden, false);
  assert.equal(mount.querySelector('.fh-sim-bar').hidden, true);
  assert.equal(mount.querySelector('.fh-flow-strip').hidden, true);
  assert.equal(mount.querySelector('.fh-pane-setup .fh-flow-diagram'), null);
  assert.ok(mount.querySelector('.fh-check-card[data-check-id="chk_glue_top"]'));

  // Trigger upstream gate failure simulation from 验机 & 运维 (Manual), then verify BLOCKED_UPSTREAM in Setup
  mount.querySelector('.fh-tab[data-tab="manual"]').click();
  const simBtn = [...mount.querySelectorAll('.fh-pane-manual .fh-sim-pill')].find(b => b.textContent.includes('BLOCKED'));
  assert.ok(simBtn);
  simBtn.click();
  mount.querySelector('.fh-tab[data-tab="setup"]').click();
  assert.equal(mount.querySelector('.fh-sim-bar').hidden, false);
  assert.match(mount.querySelector('.fh-mini-verdict').textContent, /FAULT/);
  assert.ok(mount.querySelector('.fh-check-card.is-blocked'));
  assert.match(mount.querySelector('.fh-blocked-bar').textContent, /绝不填 0/);

  // Clicking active alarm bar jumps straight to Living Manual's Option B Master-Detail Alarm screen (5 items/page left rail + single-fault right panel)
  mount.querySelector('.fh-alarm-strip').click();
  assert.equal(mount.querySelector('.fh-pane-manual').hidden, false);
  assert.ok(mount.querySelector('.fh-alarm-card.is-focused'));
  assert.equal(mount.querySelectorAll('.fh-pane-manual .fh-fault-item').length, 5);
  assert.ok(mount.querySelector('.fh-pane-manual .fh-fault-detail .fh-step-card'));
  const nextAlarmPage = [...mount.querySelectorAll('.fh-pane-manual .fh-page-btn')].find(b => b.textContent.includes('下一页'));
  assert.ok(nextAlarmPage && !nextAlarmPage.disabled);
  nextAlarmPage.click();
  assert.match(mount.querySelector('.fh-pane-manual .fh-page-info').textContent, /2 \/ 2/);

  // Switch to Verify sub-tab -> Scientific MSA qualification runs and outputs AIAG grade + %P/T + NDC table
  mount.querySelector('.fh-pane-manual .fh-sub-tab[data-subtab="verify"]').click();
  const msaBtn = [...mount.querySelectorAll('.fh-touch-btn')].find(b => b.textContent.includes('MSA 科学验机'));
  assert.ok(msaBtn);
  msaBtn.click();
  assert.match(mount.querySelector('.fh-golden-banner').textContent, /MSA 综合结论/);
  assert.ok(mount.querySelector('.fh-msa-table'));

  // Fault Reset lives exclusively on Main Monitor (not duplicated in topbar or fault manual)
  assert.equal(mount.querySelector('.fh-pane-manual .fh-reset-alarm-btn'), null);
  mount.querySelector('.fh-tab[data-tab="monitor"]').click();
  mount.querySelector('.fh-pane-monitor .fh-reset-alarm-btn').click();
  assert.equal(hmi.faultSimulation, null);

  // Switch to Replay & SPC tab -> Release Gate + SPC SVG charts + NG Wall all render cleanly
  mount.querySelector('.fh-tab[data-tab="replay"]').click();
  assert.equal(mount.querySelector('.fh-pane-replay').hidden, false);
  assert.ok(mount.querySelector('.fh-gate-banner'));

  mount.querySelector('.fh-sub-tab[data-subtab="spc"]').click();
  assert.ok(mount.querySelector('.fh-spc-svg'));
  assert.match(mount.querySelector('.fh-pane-replay').textContent, /短期能力 Cpk/);

  mount.querySelector('.fh-sub-tab[data-subtab="ngwall"]').click();
  assert.match(mount.querySelector('.fh-pane-replay').textContent, /NG 缩略图复核墙/);
});

test('multi-image classification bundle enforces strict imageId overlay alignment, real limits, and live classification flow', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<!doctype html><html><body><div id="mount"></div></body></html>');
  const prevDoc = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = prevDoc; window.close(); });

  const lidFixture = {
    name: 'Lid-Pkg-分類結果',
    activeId: 'img-good',
    images: [
      {id: 'img-good', name: '17_22.bmp', width: 1280, height: 1024},
      {id: 'img-unweld', name: '未焊_01.bmp', width: 1280, height: 1024},
    ],
    purposeScheme: {
      operatorGraph: {
        nodes: [
          {id: 'shared_preprocess', title: '主工件定位'},
          {id: 'objects', title: '歪斜与包含分析'},
          {id: 'unweld_analysis', title: '动态焊缝环带未焊检测'},
        ],
        edges: [
          {from: 'shared_preprocess', to: 'objects'},
          {from: 'shared_preprocess', to: 'unweld_analysis'},
          {from: 'objects', to: 'unweld_analysis'},
        ],
      },
      classificationSpec: {
        id: 'lid-pkg-three-class-r6',
        categories: [
          {id: 'UNWELDED', label: '未焊（焊缝亮带缺失）', quality: 'bad'},
          {id: 'SKEW', label: '歪斜（盖板超出底座）', quality: 'bad'},
          {id: 'GOOD', label: '正常', quality: 'good'},
          {id: 'UNKNOWN', label: '证据不足', quality: 'undetermined'},
        ],
        rules: [
          {id: 'unwelded', categoryId: 'UNWELDED', when: {metric: 'unweldedSupported', equals: true}},
          {id: 'overhang', categoryId: 'SKEW', when: {all: [{metric: 'unweldedSupported', equals: false}, {metric: 'skewSupported', equals: true}]}},
          {id: 'containment', categoryId: 'GOOD', when: {all: [{metric: 'unweldedSupported', equals: false}, {metric: 'weldedSupported', equals: true}, {metric: 'skewSupported', equals: false}, {metric: 'containedSupported', equals: true}]}},
        ],
        conflicts: {mode: 'priority', priority: ['unwelded', 'overhang', 'containment']},
        coverage: {policy: 'fallback', fallbackCategoryId: 'UNKNOWN'},
        fault: {exit: 'FAULT'},
      },
    },
    datasetExecutions: [{
      units: [
        {imageIds: ['img-good'], finalExit: 'PRODUCT:GOOD', runIds: ['r-prep-g', 'r-obj-g', 'r-unw-g']},
        {imageIds: ['img-unweld'], finalExit: 'PRODUCT:UNWELDED', runIds: ['r-prep-u', 'r-obj-u', 'r-unw-u']},
      ],
    }],
    algorithmRuns: [
      {runId: 'r-prep-g', schemeNodeId: 'shared_preprocess', parameters: {search: {seedLevel: 55, minAreaPx: 50000}}, result: {valid: true, bbox: [310, 280, 700, 560], shared_data: {areaPx: 390000, minAreaPx: 50000}}},
      {
        runId: 'r-obj-g', schemeNodeId: 'objects',
        parameters: {decision: {pixelTolerancePx: 4}},
        result: {
          valid: true,
          clearance: {top: {nominal: 10.3, low: 3.6, high: 16.7}, bottom: {nominal: 2.8, low: -2, high: 10}, left: {nominal: 1.3, low: -1, high: 8}, right: {nominal: 16.2, low: 9, high: 22}},
          modelClearance: {nominalPx: 2.7, candidateFamilyMinimumPx: -0.4},
          boundaryChecks: [{id: 'model_clearance', status: 'PASS', threshold: {minimumPx: -4}}],
        },
        structuredLayers: [{id: 'coherent-objects', imageId: 'img-good', objects: [{id: 'lid-model', type: 'polyline', geometry: {points: [[326, 313], [1015, 313], [1015, 843], [326, 843]]}}]}],
      },
      {
        runId: 'r-unw-g', schemeNodeId: 'unweld_analysis',
        parameters: {decision: {minRingBrightFrac: 0.35, minSideBrightFrac: 0.2, minRingContrastDelta: 35, contrastOffset: 45}},
        result: {
          ringBrightFraction: 0.626, minSideBrightFraction: 0.42, ringContrastDelta: 78.3,
          sidesBrightFraction: {top: 0.42, bottom: 0.53, left: 0.68, right: 0.52},
          sidesContrastDelta: {top: 45.5, bottom: 68.2, left: 86.8, right: 53.7},
          thresholds: {minRingBrightFrac: 0.35, minSideBrightFrac: 0.2, minRingContrastDelta: 35},
        },
        structuredLayers: [{id: 'lid-weld-outer', imageId: 'img-good', objects: [{id: 'lid-weld-outer', type: 'polyline', geometry: {points: [[326, 313], [1014, 313], [1014, 842], [326, 842]]}}]}],
      },
      // Second image intentionally LAST in algorithmRuns with shifted coordinates (~130px higher!)
      {runId: 'r-prep-u', schemeNodeId: 'shared_preprocess', parameters: {search: {seedLevel: 55, minAreaPx: 50000}}, result: {valid: true, bbox: [300, 180, 700, 550], shared_data: {areaPx: 380000, minAreaPx: 50000}}},
      {
        runId: 'r-obj-u', schemeNodeId: 'objects',
        parameters: {decision: {pixelTolerancePx: 4}},
        result: {
          valid: true,
          clearance: {top: {nominal: -20, low: -25, high: -10}, bottom: {nominal: 12, low: 5, high: 18}, left: {nominal: 4, low: 0, high: 9}, right: {nominal: 3, low: -1, high: 8}},
          modelClearance: {nominalPx: -20, candidateFamilyMinimumPx: -22},
          boundaryChecks: [{id: 'model_clearance', status: 'FAIL', threshold: {minimumPx: -4}}],
        },
        structuredLayers: [{id: 'coherent-objects', imageId: 'img-unweld', objects: [{id: 'lid-model', type: 'polyline', geometry: {points: [[307, 186], [1004, 186], [1004, 737], [307, 737]]}}]}],
      },
      {
        runId: 'r-unw-u', schemeNodeId: 'unweld_analysis',
        parameters: {decision: {minRingBrightFrac: 0.35, minSideBrightFrac: 0.2, minRingContrastDelta: 35, contrastOffset: 45}},
        result: {
          ringBrightFraction: 0.132, minSideBrightFraction: 0.077, ringContrastDelta: 4.4,
          sidesBrightFraction: {top: 0.077, bottom: 0.14, left: 0.18, right: 0.13},
          sidesContrastDelta: {top: 1.2, bottom: 5.5, left: 7.8, right: 3.1},
          thresholds: {minRingBrightFrac: 0.35, minSideBrightFrac: 0.2, minRingContrastDelta: 35},
        },
        structuredLayers: [{id: 'lid-weld-outer', imageId: 'img-unweld', objects: [{id: 'lid-weld-outer', type: 'polyline', geometry: {points: [[307, 186], [1004, 186], [1004, 737], [307, 737]]}}]}],
      },
    ],
  };

  const bundle = compileFactoryBundle(lidFixture);
  assert.equal(bundle.goldenSamples.length, 2);

  // Bug #2 regression check: img-good MUST keep y=313 (NOT img-unweld's y=186!) AND include BOTH objects + unweld layers
  const goodSample = bundle.goldenSamples[0];
  assert.equal(goodSample.id, 'img-good');
  const goodWeldOv = goodSample.overlays.find(o => o.id === 'lid-weld-outer');
  const goodModelOv = goodSample.overlays.find(o => o.id === 'lid-model');
  assert.ok(goodWeldOv && goodModelOv);
  assert.equal(goodWeldOv.geometry.points[0][1], 313);
  assert.equal(goodModelOv.geometry.points[0][1], 313);

  // Bug #3 regression check: real numeric checks, one-sided LSL, and nested tunable params extracted
  assert.ok(bundle.contracts.output.checks.some(c => c.id === 'chk_weld_ring_bright' && c.lsl === 35 && c.usl === null));
  assert.ok(bundle.contracts.output.checks.some(c => c.id === 'chk_lid_clearance' && c.lsl === -4));
  assert.ok(bundle.contracts.tunableParams.some(p => p.paramPath === 'unweld_analysis.decision.minRingBrightFrac' && p.defaultValue === 0.35));

  // Bug #1 regression check: priority short-circuiting (img-unweld fails BOTH weld & clearance, yet Priority 1 UNWELDED wins & bypasses SKEW)
  const unwSample = bundle.goldenSamples[1];
  const unwEv = evaluateSample(bundle, unwSample);
  assert.equal(unwEv.outcome, 'NG');
  assert.equal(unwEv.category.id, 'UNWELDED');
  assert.equal(unwEv.classification.ruleTrace.find(r => r.categoryId === 'UNWELDED').status, 'MATCHED');
  assert.equal(unwEv.classification.ruleTrace.find(r => r.categoryId === 'SKEW').status, 'BYPASSED');
  assert.ok(unwEv.ngReasons.some(r => r.text.includes('13.2 %') && r.text.includes('35 %')));

  // HMI renders clean Monitor first (with live Defect Rate & NG Pareto bars), then Classification Flow in Setup
  const mount = document.getElementById('mount');
  const hmi = new FactoryRuntimeHmi(mount, {bundle});
  t.after(() => hmi.destroy());
  assert.equal(mount.querySelector('.fh-pane-monitor').hidden, false);
  assert.equal(mount.querySelector('.fh-pane-monitor .fh-flow-diagram'), null);
  assert.match(mount.querySelector('.fh-pane-monitor').textContent, /不良率.*50\.0%/);
  assert.match(mount.querySelector('.fh-pane-monitor .fh-ng-pareto').textContent, /未焊.*1 件 · 100%/);
  mount.querySelector('.fh-tab[data-tab="setup"]').click();
  // Classification flow is hidden by default in Setup to keep top canvas uncluttered, and opens on explicit toggle
  assert.equal(mount.querySelector('.fh-pane-setup .fh-flow-diagram'), null);
  mount.querySelector('.fh-flow-toggle-btn').click();
  assert.ok(mount.querySelector('.fh-pane-setup .fh-flow-diagram'));
  assert.equal(mount.querySelectorAll('.fh-pane-setup .fh-flow-node').length >= 5, true);
  // Jump to UNWELDED sample -> NG reason box appears with real measured vs limit numbers
  hmi.sampleIdx = 1;
  hmi.render();
  assert.ok(mount.querySelector('.fh-ng-reasons'));
  assert.match(mount.querySelector('.fh-ng-reasons').textContent, /13\.2 %.*35 %/);

  // Master-Detail Touch Setup: Level 1 list shows zero inline steppers; tap a check card to open dedicated Level 2 editor
  assert.equal(mount.querySelectorAll('.fh-pane-setup .fh-stepper-val-btn').length, 0);
  const firstMetricHead = mount.querySelector('.fh-check-card[data-check-id="chk_weld_ring_bright"] .fh-check-head');
  assert.ok(firstMetricHead);
  firstMetricHead.click();
  assert.ok(mount.querySelector('.fh-detail-nav'));
  assert.equal(mount.querySelectorAll('.fh-check-card').length, 1);
  assert.ok(mount.querySelector('.fh-check-card.is-expanded.is-detail-view'));

  // Tap LSL numeric readout -> opens evolved TouchKeypadSheet & updates tolerance via keypad buttons
  const lslBtn = mount.querySelector('.fh-check-card.is-expanded .fh-stepper-val-btn');
  assert.ok(lslBtn);
  lslBtn.click();
  assert.equal(mount.querySelector('.fh-keypad-backdrop').hidden, false);
  mount.querySelector('.fh-kp-key[data-key="清空"]').click();
  mount.querySelector('.fh-kp-key[data-key="4"]').click();
  mount.querySelector('.fh-kp-key[data-key="0"]').click();
  mount.querySelector('.fh-kp-key[data-key="确认"]').click();
  assert.equal(hmi.draftConfig.tolerances[hmi.selectedCheckId].lsl, 40);

  // Back button returns cleanly to Master check list with zero stacked steppers
  mount.querySelector('.fh-detail-back').click();
  assert.equal(mount.querySelector('.fh-detail-nav'), null);
  assert.equal(mount.querySelectorAll('.fh-check-card').length >= 3, true);
  assert.equal(mount.querySelectorAll('.fh-pane-setup .fh-stepper-val-btn').length, 0);

  // Save mode toggle lives exclusively in 验机 & 运维 -> 存图与设备 IO; recipe import lives in 设置 -> 本机配方库
  mount.querySelector('.fh-tab[data-tab="manual"]').click();
  mount.querySelector('.fh-pane-manual .fh-sub-tab[data-subtab="ops"]').click();
  mount.querySelector('.fh-pane-manual .fh-save-pill').click();
  assert.equal(hmi.imageSaveMode, 'all');

  mount.querySelector('.fh-tab[data-tab="settings"]').click();
  mount.querySelector('.fh-pane-settings .fh-sub-tab[data-subtab="recipes"]').click();
  assert.ok(mount.querySelector('.fh-pane-settings .fh-import-recipe-btn'));
});

test('quality-engine computes SPC Cpk/Ppk/Nelson drift rules, MSA %P/T & NDC, and release gate blocking', () => {
  // 1. Two-sided SPC with monotonic 6-point drift triggers WE-3 early warning before OOS!
  const driftSeries = [148.0, 149.2, 150.5, 151.9, 153.4, 155.1, 156.8, 158.0];
  const spc = computeSpcMetrics(driftSeries, {lsl: 130, usl: 170});
  assert.equal(spc.specType, 'two-sided');
  assert.ok(spc.cpk > 0 && spc.ppk > 0);
  assert.ok(spc.cpk > spc.ppk, 'within-run Cpk exceeds overall Ppk when monotonic drift is present');
  assert.ok(spc.nelsonAlerts.some(a => a.rule === 'WE-3'));

  // 2. One-sided lower-bound SPC (e.g. weld bright >= 35%) computes valid Cpk without NaN
  const weldSpc = computeSpcMetrics([61.2, 62.6, 59.8, 63.1, 60.5, 64.0], {lsl: 35, usl: null});
  assert.equal(weldSpc.specType, 'lower-only');
  assert.ok(weldSpc.cpk > 2.0);
  assert.equal(weldSpc.ca, null);
  assert.match(buildSpcChartSvg('control', [61.2, 62.6, 59.8], weldSpc, {lsl: 35, unit: '%'}), /<svg/);
  assert.match(buildSpcChartSvg('histogram', [61.2, 62.6, 59.8], weldSpc, {lsl: 35, unit: '%'}), /<svg/);
  assert.match(buildSpcChartSvg('boxplot', [61.2, 62.6, 59.8], weldSpc, {lsl: 35, unit: '%', groups: [{label: '上', values: [61, 62]}]}), /<svg/);

  // 3. Scientific MSA study computes sigmaRepeat, %P/T, %GRR, NDC, and AIAG grade
  const bundle = compileFactoryBundle(padcProjectFixture());
  const msaStatic = runMsaStudy(bundle, bundle.goldenSamples, {cycles: 10, mode: 'static'});
  const msaDyn = runMsaStudy(bundle, bundle.goldenSamples, {cycles: 10, mode: 'dynamic'});
  assert.equal(msaStatic.overallGrade, 'PASS');
  assert.ok(msaStatic.perCheck.length >= 3);
  assert.ok(msaDyn.perCheck[0].sigmaRepeat > msaStatic.perCheck[0].sigmaRepeat);
  assert.ok(msaStatic.perCheck[0].pctTolerance < 10);

  // 4. Release gate blocks any NG->OK escape when maxNgToOk = 0
  const gateBlocked = evaluateReleaseGate({matrix: {okToOk: 10, okToNg: 0, ngToOk: 1, ngToNg: 5, toFault: 0, categoryChanged: 1}}, {maxNgToOk: 0, maxOkToNg: 0});
  assert.equal(gateBlocked.passed, false);
  assert.match(gateBlocked.summary, /漏检风险/);
  const gatePassed = evaluateReleaseGate({matrix: {okToOk: 10, okToNg: 0, ngToOk: 0, ngToNg: 6, toFault: 0, categoryChanged: 0}}, {maxNgToOk: 0, maxOkToNg: 0});
  assert.equal(gatePassed.passed, true);
});

test('multi-workpiece factory runtime evaluates 20-slot tray-grid (with EMPTY & isolated FAULT) and 20-specimen microscope dynamic-multi independently', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<!doctype html><html><body><div id="mount"></div></body></html>');
  const prevDoc = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = prevDoc; window.close(); });

  // 1) Legacy PadC crystals are automatically lifted into independent WorkpieceInstance results
  const padcBundle = compileFactoryBundle(padcProjectFixture());
  assert.equal(padcBundle.goldenSamples[0].workpieces.length, 2);
  const padcTight = evaluateSample(padcBundle, padcBundle.goldenSamples[0], {tolerances: {chk_glue_side: {specEnabled: true, lsl: 140, usl: 160}}});
  assert.equal(padcTight.frameSummary.isMultiWorkpiece, true);
  assert.equal(padcTight.frameSummary.okCount, 1);
  assert.equal(padcTight.frameSummary.ngCount, 1);
  assert.equal(padcTight.workpieceResults.find(w => w.instanceId === 'left').outcome, 'OK');
  assert.equal(padcTight.workpieceResults.find(w => w.instanceId === 'right').outcome, 'NG');
  const padcTelemetry = buildTelemetryRows(padcBundle, {stationId: 'VISION-02'}, padcTight, padcBundle.goldenSamples[0]);
  assert.equal(padcTelemetry.eventRows.length, 2);
  assert.equal(padcTelemetry.eventRows.find(r => r.instance_id === 'left').outcome, 'OK');
  assert.equal(padcTelemetry.eventRows.find(r => r.instance_id === 'right').outcome, 'NG');

  // 2) 4x5 = 20-slot tray-grid: 17 OK, 1 NG (R2C4), 1 EMPTY (R3C2), 1 isolated FAULT (R4C5)
  const trayWorkpieces = [];
  const trayOverlays = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 5; c++) {
      const idx = r * 5 + c;
      const slotId = `R${r + 1}C${c + 1}`;
      const wpId = `wp-${slotId}`;
      const isNg = slotId === 'R2C4';
      const isEmpty = slotId === 'R3C2';
      const isFault = slotId === 'R4C5';
      trayWorkpieces.push({
        instanceId: wpId,
        slot: {id: slotId, row: r, col: c, index: idx},
        ...(isEmpty ? {empty: true} : {}),
        ...(isFault ? {fault: {code: 'V-INST-TIMEOUT', reason: '单槽轮廓拟合超时'}} : {}),
        metrics: isEmpty || isFault ? {} : {chk_defect_area: isNg ? 48.5 : 3.2},
      });
      trayOverlays.push({
        id: `ov-${slotId}`,
        type: 'roi',
        instanceId: wpId,
        slot: {id: slotId, row: r, col: c, index: idx},
        geometry: {points: [{x: 50 + c * 200, y: 50 + r * 200}, {x: 200 + c * 200, y: 50 + r * 200}, {x: 200 + c * 200, y: 200 + r * 200}, {x: 50 + c * 200, y: 200 + r * 200}]},
      });
    }
  }
  const trayBundle = compileFactoryBundle({
    name: '20穴载盘视觉复核',
    activeId: 'tray-1',
    images: [{id: 'tray-1', name: 'tray_01.bmp', width: 1200, height: 1000}],
    purposeScheme: {
      execution: {
        multiplicity: {mode: 'tray-grid', rows: 4, cols: 5, slotOrder: 'row-major', allowEmptySlots: true, isolateInstanceFailures: true},
      },
      operatorGraph: {
        nodes: [{id: 'inspect', title: '20穴载盘检测'}],
        edges: [],
      },
    },
    algorithmRuns: [{
      runId: 'run-tray',
      schemeNodeId: 'inspect',
      result: {
        checkDefs: [{id: 'chk_defect_area', title: '表面瑕疵面积', unit: 'px²', lsl: 0, usl: 15, specEnabled: true}],
        workpieces: trayWorkpieces,
      },
      structuredLayers: [{id: 'tray-layer', imageId: 'tray-1', objects: trayOverlays}],
    }],
  });

  const trayEval = evaluateSample(trayBundle, trayBundle.goldenSamples[0]);
  assert.equal(trayEval.frameSummary.mode, 'tray-grid');
  assert.equal(trayEval.frameSummary.totalInstances, 20);
  assert.equal(trayEval.frameSummary.okCount, 17);
  assert.equal(trayEval.frameSummary.ngCount, 1);
  assert.equal(trayEval.frameSummary.emptyCount, 1);
  assert.equal(trayEval.frameSummary.faultCount, 1);
  assert.equal(trayEval.frameSummary.yieldPct, 94.4); // 17 / (17 + 1), EMPTY & FAULT excluded from yield denominator!
  assert.equal(trayEval.workpieceResults.find(w => w.slot?.id === 'R2C4').outcome, 'NG');
  assert.equal(trayEval.workpieceResults.find(w => w.slot?.id === 'R3C2').outcome, 'EMPTY');
  assert.equal(trayEval.workpieceResults.find(w => w.slot?.id === 'R4C5').outcome, 'FAULT');
  assert.equal(trayEval.workpieceResults.find(w => w.slot?.id === 'R1C1').outcome, 'OK');

  const mount = document.getElementById('mount');
  const trayHmi = new FactoryRuntimeHmi(mount, {bundle: trayBundle});
  t.after(() => trayHmi.destroy());
  // Monitor shows 4x5 clickable tray matrix & independent workpiece counts (17 OK + 1 NG + 1 FAULT = 19 total non-empty)
  assert.equal(mount.querySelectorAll('.fh-pane-monitor .fh-tray-cell').length, 20);
  assert.equal(trayHmi.shiftStats.ok, 17);
  assert.equal(trayHmi.shiftStats.ng, 1);
  assert.equal(trayHmi.shiftStats.empty, 1);
  assert.equal(trayHmi.shiftStats.fault, 1);

  // Clicking NG slot R2C4 on Monitor jumps to Setup scoped ONLY to R2C4 as active template instance
  mount.querySelector('.fh-pane-monitor .fh-tray-cell[data-workpiece-id="wp-R2C4"]').click();
  assert.equal(mount.querySelector('.fh-pane-setup').hidden, false);
  assert.equal(trayHmi.selectedWorkpieceId, 'wp-R2C4');
  assert.equal(mount.querySelector('.fh-pane-setup .fh-tpl-select').value, 'wp-R2C4');
  assert.equal(mount.querySelectorAll('.fh-pane-setup .fh-tray-cell').length, 0); // Setup uses clean 1-row template selector, never dumps 20 cells into sidebar!
  assert.equal(mount.querySelectorAll('.fh-pane-setup .fh-check-card').length, 2); // gate + chk_defect_area for R2C4 only

  // Switching template selector to EMPTY slot R3C2 shows empty note with zero fake NG checks
  const tplSel = mount.querySelector('.fh-pane-setup .fh-tpl-select');
  tplSel.value = 'wp-R3C2';
  tplSel.onchange();
  assert.match(mount.querySelector('.fh-wp-detail-card').textContent, /空槽位/);
  assert.equal(mount.querySelectorAll('.fh-pane-setup .fh-check-card').length, 0);

  // 3) 20-specimen static microscope dynamic-multi (NO slot, NO pose; 1 CLIPPED_BORDER excluded from yield; 1 guided pose check)
  const microWorkpieces = [];
  const microOverlays = [];
  for (let i = 1; i <= 20; i++) {
    const id = `specimen-${String(i).padStart(2, '0')}`;
    const isClipped = i === 20;
    const isNg = i === 5 || i === 12;
    microWorkpieces.push({
      instanceId: id,
      ...(isClipped ? {instanceCondition: {evaluable: false, reason: 'CLIPPED_BORDER'}} : {instanceCondition: {evaluable: true}}),
      ...(i === 1 ? {pose: {x: 112.5, y: 84.0, thetaDeg: 18.5, unit: 'px'}} : {}),
      metrics: isClipped ? {} : {chk_scratch_len: isNg ? 42.0 : 1.5},
    });
    microOverlays.push({
      id: `ov-${id}`,
      type: 'roi',
      instanceId: id,
      ...(isClipped ? {instanceCondition: {evaluable: false, reason: 'CLIPPED_BORDER'}} : {}),
      geometry: {points: [{x: 20 + (i % 5) * 180, y: 20 + Math.floor(i / 5) * 180}, {x: 120 + (i % 5) * 180, y: 20 + Math.floor(i / 5) * 180}, {x: 120 + (i % 5) * 180, y: 120 + Math.floor(i / 5) * 180}]},
    });
  }
  const microBundle = compileFactoryBundle({
    name: '显微镜一次采图多样本瑕疵检出',
    activeId: 'slide-1',
    images: [{id: 'slide-1', name: 'slide_01.bmp', width: 2048, height: 1536}],
    purposeScheme: {
      execution: {
        multiplicity: {mode: 'dynamic-multi', ordering: 'reading-order', borderOrOverlapPolicy: 'exclude-from-yield', isolateInstanceFailures: true},
      },
      operatorGraph: {nodes: [{id: 'micro', title: '显微镜多样本瑕疵检测'}], edges: []},
    },
    algorithmRuns: [{
      runId: 'run-micro',
      schemeNodeId: 'micro',
      result: {
        checkDefs: [{id: 'chk_scratch_len', title: '划痕长度', unit: 'μm', lsl: 0, usl: 10, specEnabled: true}],
        workpieces: microWorkpieces,
      },
      structuredLayers: [{id: 'micro-layer', imageId: 'slide-1', objects: microOverlays}],
    }],
  });

  const microEval = evaluateSample(microBundle, microBundle.goldenSamples[0]);
  assert.equal(microEval.frameSummary.mode, 'dynamic-multi');
  assert.equal(microEval.frameSummary.okCount, 17);
  assert.equal(microEval.frameSummary.ngCount, 2);
  assert.equal(microEval.frameSummary.excludedCount, 1);
  assert.equal(microEval.frameSummary.yieldPct, 89.5); // 17 / (17 + 2), CLIPPED_BORDER excluded!
  assert.equal(microEval.workpieceResults.find(w => w.instanceId === 'specimen-20').outcome, 'EXCLUDED');
  assert.equal(microEval.workpieceResults.find(w => w.instanceId === 'specimen-05').pose, null);

  trayHmi.loadBundle(microBundle);
  mount.querySelector('.fh-tab[data-tab="monitor"]').click();
  assert.equal(mount.querySelectorAll('.fh-pane-monitor .fh-wp-chip').length, 20);
  mount.querySelector('.fh-pane-monitor .fh-wp-chip[data-workpiece-id="specimen-20"]').click();
  assert.match(mount.querySelector('.fh-wp-detail-card').textContent, /压边截断/);
  assert.equal(mount.querySelector('.fh-wp-pose-line'), null); // no pose fabricated for static specimen!

  // Switching template selector to Specimen-01 (which carries optional geometric pose) renders pose cleanly
  const microSel = mount.querySelector('.fh-pane-setup .fh-tpl-select');
  microSel.value = 'specimen-01';
  microSel.onchange();
  assert.match(mount.querySelector('.fh-wp-pose-line').textContent, /x=112\.5, y=84\.0, θ=18\.5°/);
});

test('same crystal measurement pipeline generalizes dynamically across 1-crystal, 3-crystal, and 10-crystal frames without hardcoded count=3 gate', () => {
  const makeMeasurements = (count, badIdx = -1) => Array.from({length: count}, (_, i) => {
    const id = `part-${String(i + 1).padStart(2, '0')}`;
    return [
      {instanceId: id, pad: 'padA', side: 'right', radius_px: 38.0, center_to_top_px: 76.0, center_to_side_px: i === badIdx ? 96.0 : 78.0},
      {instanceId: id, pad: 'padC', normal_distance_px: 36.0, source: 'estimated_dark_ridge'},
    ];
  }).flat();

  const proj = padcProjectFixture();
  proj.images = [
    {id: 'img-1pc', name: 'frame_1pc.bmp', width: 2448, height: 2048},
    {id: 'img-3pc', name: 'frame_3pc.bmp', width: 2448, height: 2048},
    {id: 'img-10pc', name: 'frame_10pc.bmp', width: 2448, height: 2048},
  ];
  proj.activeId = 'img-1pc';
  proj.datasetExecutions = [{
    units: [
      {imageIds: ['img-1pc'], runIds: ['r-1pc']},
      {imageIds: ['img-3pc'], runIds: ['r-3pc']},
      {imageIds: ['img-10pc'], runIds: ['r-10pc']},
    ],
  }];
  proj.algorithmRuns = [
    {runId: 'r-1pc', schemeNodeId: 'report', imageId: 'img-1pc', durationMs: 25, result: {complete: true, measurements: makeMeasurements(1)}},
    {runId: 'r-3pc', schemeNodeId: 'report', imageId: 'img-3pc', durationMs: 38, result: {complete: true, measurements: makeMeasurements(3)}},
    {runId: 'r-10pc', schemeNodeId: 'report', imageId: 'img-10pc', durationMs: 85, result: {complete: true, measurements: makeMeasurements(10, 6)}},
  ];

  const bundle = compileFactoryBundle(proj);
  const gateCheck = bundle.contracts.output.checks.find(c => c.id === 'gate_rim');
  assert.equal(gateCheck.lsl, 1);
  assert.equal(gateCheck.usl, null); // NEVER hardcoded lsl=3, usl=3!

  const ev1 = evaluateSample(bundle, bundle.goldenSamples[0]);
  assert.equal(ev1.outcome, 'OK');
  assert.equal(ev1.workpieceResults.length, 1);
  assert.equal(ev1.checkResults.find(r => r.checkId === 'gate_rim').worstInstance.value, 1);

  const ev3 = evaluateSample(bundle, bundle.goldenSamples[1]);
  assert.equal(ev3.outcome, 'OK');
  assert.equal(ev3.workpieceResults.length, 3);
  assert.equal(ev3.frameSummary.okCount, 3);

  const ev10 = evaluateSample(bundle, bundle.goldenSamples[2]);
  assert.equal(ev10.outcome, 'NG');
  assert.equal(ev10.workpieceResults.length, 10);
  assert.equal(ev10.frameSummary.okCount, 9);
  assert.equal(ev10.frameSummary.ngCount, 1);
  assert.equal(ev10.workpieceResults[6].instanceId, 'part-07');
  assert.equal(ev10.workpieceResults[6].outcome, 'NG');
  assert.equal(ev10.workpieceResults[0].outcome, 'OK');
  assert.equal(ev10.workpieceResults[9].outcome, 'OK');
});

test('tuning an algorithm parameter (e.g. Kovar rim_gray_level) live-recomputes canvas overlays, activates threshold mask, preserves baseline ghost, and avoids heuristic double-counting', async t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<!doctype html><html><body><div id="mount"></div></body></html>');
  const prevDoc = globalThis.document;
  globalThis.document = window.document;
  t.after(() => { globalThis.document = prevDoc; window.close(); });

  // 1) Pure scheme override helper sets both top-level & nested paths non-destructively
  const baseScheme = {
    operatorGraph: {
      nodes: [
        {id: 'rim', parameters: {rim_gray_level: 150}},
        {id: 'unweld', parameters: {decision: {minRingBrightFrac: 0.35}}, nativePlan: {plan: {nodes: [{params: {minRingBrightFrac: 0.35}}]}}},
      ],
    },
  };
  const patchedScheme = applyParamOverridesToScheme(baseScheme, {
    'rim.rim_gray_level': 176,
    'unweld.decision.minRingBrightFrac': 0.42,
  });
  assert.equal(baseScheme.operatorGraph.nodes[0].parameters.rim_gray_level, 150, 'source scheme untouched');
  assert.equal(patchedScheme.operatorGraph.nodes[0].parameters.rim_gray_level, 176);
  assert.equal(patchedScheme.operatorGraph.nodes[1].parameters.decision.minRingBrightFrac, 0.42);
  assert.equal(patchedScheme.operatorGraph.nodes[1].nativePlan.plan.nodes[0].params.minRingBrightFrac, 0.42);

  // 2) HMI live preview wires threshold mask + live overlay recompute + baseline ghost + clean reset
  const bundle = compileFactoryBundle(padcProjectFixture());
  const originalOverlays = bundle.goldenSamples[0].overlays;
  const previewCalls = [];

  const mount = document.getElementById('mount');
  const hmi = new FactoryRuntimeHmi(mount, {
    bundle,
    initialTab: 'setup',
    onPreviewParams: async ({sample, paramOverrides}) => {
      previewCalls.push(paramOverrides);
      const shiftedOverlays = originalOverlays.map(o => ({
        ...o,
        geometry: {
          ...o.geometry,
          points: (o.geometry?.points || []).map(pt =>
            Array.isArray(pt) ? [pt[0] + 6, pt[1] + 3] : {x: pt.x + 6, y: pt.y + 3},
          ),
        },
      }));
      const nextValues = JSON.parse(JSON.stringify(sample.valuesByCheck));
      nextValues.chk_glue_top[0].value = 161.25; // exact real value returned by backend
      const nextWorkpieces = JSON.parse(JSON.stringify(sample.workpieces));
      nextWorkpieces[0].valuesByCheck.chk_glue_top[0].value = 161.25;
      return {
        ok: true,
        mode: 'live',
        elapsedMs: 124,
        samplePatch: {
          overlays: shiftedOverlays,
          valuesByCheck: nextValues,
          workpieces: nextWorkpieces,
          cycleMs: 124,
          liveParamKey: computeParamOverridesKey(paramOverrides),
        },
      };
    },
  });
  t.after(() => hmi.destroy());

  // Open Level 2 editor for gate_rim (which owns rim.rim_gray_level = Kovar 内缘灰度阈值)
  const gateHead = mount.querySelector('.fh-check-card[data-check-id="gate_rim"] .fh-check-head');
  assert.ok(gateHead);
  gateHead.click();
  const plusBtn = mount.querySelector('.fh-tunable-ctrl .fh-step-btn:last-child');
  assert.ok(plusBtn);
  plusBtn.click(); // 150 -> 152

  // Immediately activates real-pixel threshold mask preview & HUD status
  assert.equal(hmi.draftConfig.paramOverrides['rim.rim_gray_level'], 152);
  assert.deepEqual(hmi.canvasSetup.thresholdPreview, {threshold: 152, label: 'Kovar 内缘灰度阈值', enabled: true});
  assert.equal(mount.querySelector('.fh-preview-hud').hidden, false);
  assert.match(mount.querySelector('.fh-preview-mask-btn').textContent, /152.*开/);

  // Wait for debounced live recompute (40ms) to complete
  await new Promise(r => setTimeout(r, 90));
  assert.equal(previewCalls.length, 1);
  assert.equal(previewCalls[0]['rim.rim_gray_level'], 152);

  // Canvas receives REAL shifted overlays AND preserves original baseline overlays for yellow ghost diff!
  const xOf = pt => (Array.isArray(pt) ? pt[0] : pt.x);
  assert.equal(xOf(hmi.canvasSetup.sample.overlays[0].geometry.points[0]), xOf(originalOverlays[0].geometry.points[0]) + 6);
  assert.equal(xOf(hmi.canvasSetup.baselineOverlays[0].geometry.points[0]), xOf(originalOverlays[0].geometry.points[0]));
  assert.match(mount.querySelector('.fh-preview-pill.is-live').textContent, /实算已更新.*124 ms.*轮廓位移 6\.7 px.*数值变动.*黄虚线/);

  // Evaluator uses exact live-recomputed value (161.25) with ZERO double-applied JS heuristic shift!
  const evAfter = evaluateSample(bundle, hmi.currentSample(), {paramOverrides: hmi.draftConfig.paramOverrides});
  assert.equal(evAfter.workpieceResults[0].checkResults.find(r => r.checkId === 'chk_glue_top').instances[0].value, 161.25);

  // Clicking "恢复出厂" restores original overlays and clears baseline ghost & HUD
  const resetBtn = [...mount.querySelectorAll('.fh-setup-footer .fh-foot-btn')].find(b => b.textContent.includes('恢复出厂'));
  assert.ok(resetBtn);
  resetBtn.click();
  assert.equal(xOf(hmi.canvasSetup.sample.overlays[0].geometry.points[0]), xOf(originalOverlays[0].geometry.points[0]));
  assert.equal(hmi.canvasSetup.baselineOverlays, null);
  assert.equal(hmi.canvasSetup.thresholdPreview, null);
  assert.equal(mount.querySelector('.fh-preview-hud').hidden, true);
});

test('factory bundle and scheme lint prevent cross-node tunable parameter leakage and semantic misclassification', () => {
  // 1) Compiled PadC bundle strictly isolates node parameters: glue checks MUST NOT leak rim.rim_gray_level
  const bundle = compileFactoryBundle(padcProjectFixture());
  assert.equal(bundle.contracts.lintIssues.filter(i => i.code === 'MEASUREMENT_EVIDENCE_INVALID').length, 4);
  const gateChk = bundle.contracts.output.checks.find(c => c.id === 'gate_rim');
  const glueTop = bundle.contracts.output.checks.find(c => c.id === 'chk_glue_top');
  const glueSide = bundle.contracts.output.checks.find(c => c.id === 'chk_glue_side');
  const glueRad = bundle.contracts.output.checks.find(c => c.id === 'chk_glue_radius');
  const padcChk = bundle.contracts.output.checks.find(c => c.id === 'chk_padc_normal');
  assert.deepEqual(gateChk.tunableParamPaths, ['rim.rim_gray_level']);
  assert.deepEqual(glueTop.tunableParamPaths, []);
  assert.deepEqual(glueSide.tunableParamPaths, []);
  assert.deepEqual(glueRad.tunableParamPaths, []);
  assert.deepEqual(padcChk.tunableParamPaths, ['padc.min_ridge_contrast']);

  // 2) If Agent explicitly decides to expose a gradient param on glue, it binds ONLY to glue checks with gradient semantics (unit gray/px)
  const projWithGlueGrad = padcProjectFixture();
  projWithGlueGrad.purposeScheme.operatorGraph.nodes.find(n => n.id === 'glue').parameters = {um_per_px: 2, glue_edge_gradient: 4};
  const bundleWithGrad = compileFactoryBundle(projWithGlueGrad);
  assert.deepEqual(bundleWithGrad.contracts.lintIssues.filter(i => i.severity === 'error' && !i.code.startsWith('MEASUREMENT_')), []);
  const gradParam = bundleWithGrad.contracts.tunableParams.find(t => t.paramPath === 'glue.glue_edge_gradient');
  assert.ok(gradParam);
  assert.equal(gradParam.unit, 'gray/px');
  assert.match(gradParam.label, /梯度/);
  assert.deepEqual(bundleWithGrad.contracts.output.checks.find(c => c.id === 'chk_glue_top').tunableParamPaths, ['glue.glue_edge_gradient']);
  assert.deepEqual(bundleWithGrad.contracts.output.checks.find(c => c.id === 'gate_rim').tunableParamPaths, ['rim.rim_gray_level']);

  // 3) lintFactoryBundle catches cross-node leakage, unknown paths, and gradient->gray semantic misclassification
  const broken = JSON.parse(JSON.stringify(bundleWithGrad));
  broken.contracts.output.checks.find(c => c.id === 'chk_glue_top').tunableParamPaths.push('rim.rim_gray_level', 'ghost.missing_param');
  broken.contracts.tunableParams.find(t => t.paramPath === 'glue.glue_edge_gradient').unit = 'gray';
  const issues = lintFactoryBundle(broken);
  assert.ok(issues.some(i => i.code === 'TUNABLE_CROSS_NODE_LEAK' && i.severity === 'error'));
  assert.ok(issues.some(i => i.code === 'TUNABLE_UNKNOWN_PATH' && i.severity === 'error'));
  assert.ok(issues.some(i => i.code === 'TUNABLE_UNIT_SEMANTIC_MISMATCH' && i.severity === 'error'));

  // 4) Workpiece scheme compiler rejects cross-node fieldTunables declarations
  const badPlan = {
    schema: 'agentcv-purpose-scheme-2',
    id: 'plan-lint-test',
    execution: {unit: 'workpiece', inputSlots: [{id: 'primary', required: true}]},
    classificationSpec: {
      schema: 'agentcv-classification-spec-1',
      id: 'cls-lint-test',
      provenance: [{type: 'human-requirement', status: 'confirmed', ref: 'qa'}],
      categories: [{id: 'OK', label: '合格', quality: 'good'}, {id: 'NG', label: '不良', quality: 'bad'}],
      metrics: [{id: 'ok', type: 'boolean'}],
      rules: [
        {id: 'r_ok', priority: 1, categoryId: 'OK', when: {metric: 'ok', equals: true}},
        {id: 'r_ng', priority: 2, categoryId: 'NG', when: {metric: 'ok', equals: false}},
      ],
      conflicts: {mode: 'priority'},
      coverage: {policy: 'fallback', fallbackCategoryId: 'NG'},
      missing: {NOT_FOUND: 'NG', MISSING: 'NG', SKIPPED: 'NG'},
      aggregation: {mode: 'priority', order: ['NG', 'OK']},
      fault: {exit: 'FAULT'},
    },
    metricBindings: [{metric: 'ok', nodeId: 'glue', path: 'valid'}],
    operatorGraph: {
      nodes: [
        {id: 'rim', title: '定位', code: 'result={"valid":True}', parameters: {rim_gray_level: 150}, expected_outputs: [{id: 'frames', type: 'evidence', role: 'result'}], documentation: '定位节点'},
        {
          id: 'glue',
          title: '胶点',
          code: 'result={"valid":True}',
          parameters: {um_per_px: 2},
          fieldTunables: [{key: 'rim_gray_level', paramPath: 'rim.rim_gray_level', nodeId: 'rim'}],
          inputs: {frames: {nodeId: 'rim', artifactId: 'frames'}},
          expected_outputs: [{id: 'dots', type: 'evidence', role: 'result'}],
          documentation: '胶点节点',
        },
      ],
      edges: [{from: 'rim', to: 'glue'}],
    },
  };
  const planCheck = compileWorkpiecePlan(badPlan);
  assert.equal(planCheck.ok, false);
  assert.ok(planCheck.errors.some(e => e.code === 'FIELD_TUNABLE_CROSS_NODE'));

  // 5) Visual observability lint catches unanchored overlays, invisible checks, invisible tunable params, and scheme nodes lacking visual outputs
  const blindBundle = JSON.parse(JSON.stringify(bundleWithGrad));
  blindBundle.goldenSamples[0].overlays[0].checkId = null;
  blindBundle.contracts.output.checks.push({
    id: 'chk_invisible',
    kind: 'measurement',
    nodeId: 'glue',
    title: '无图检测项',
    tunableParamPaths: [],
  });
  blindBundle.contracts.tunableParams.push({
    paramPath: 'ghost_node.thresh',
    nodeId: 'glue',
    key: 'thresh',
    label: '悬空参数',
    unit: 'gray',
    defaultValue: 100,
    min: 50,
    max: 150,
    step: 2,
  });
  const visIssues = lintFactoryBundle(blindBundle);
  assert.ok(visIssues.some(i => i.code === 'OVERLAY_UNANCHORED_CHECK' && i.severity === 'error'));
  assert.ok(visIssues.some(i => i.code === 'TUNABLE_UNBOUND_TO_CHECK' && i.severity === 'error'));

  // Check with zero overlays AND zero nodePreviewImages triggers BOTH CHECK_NO_VISUAL_REPRESENTATION & TUNABLE_NO_VISUAL_FEEDBACK
  const noVisBundle = JSON.parse(JSON.stringify(bundle));
  noVisBundle.contracts.output.checks.push({
    id: 'chk_no_vis',
    kind: 'measurement',
    nodeId: 'report',
    title: '缺失可视化项',
    tunableParamPaths: ['report.edge_thresh'],
  });
  noVisBundle.contracts.tunableParams.push({
    paramPath: 'report.edge_thresh',
    nodeId: 'report',
    key: 'edge_thresh',
    label: '缺失可视化阈值',
    unit: 'gray',
    defaultValue: 120,
    min: 50,
    max: 200,
    step: 2,
  });
  // Remove any overlay pointing to report so report truly has zero visual evidence
  for (const ov of noVisBundle.goldenSamples[0].overlays) {
    if (ov.nodeId === 'report') ov.nodeId = 'glue';
  }
  const noVisIssues = lintFactoryBundle(noVisBundle);
  assert.ok(noVisIssues.some(i => i.code === 'CHECK_NO_VISUAL_REPRESENTATION' && i.path.includes('chk_no_vis')));
  assert.ok(noVisIssues.some(i => i.code === 'TUNABLE_NO_VISUAL_FEEDBACK' && i.path.includes('report.edge_thresh')));

  // Scheme-level lint warns when a node exposes tunable params with zero save_layers/save_image downstream
  const blindScheme = JSON.parse(JSON.stringify(badPlan));
  delete blindScheme.operatorGraph.nodes[1].fieldTunables;
  const blindCheck = compileWorkpiecePlan(blindScheme);
  assert.ok(!blindCheck.errors.some(e => e.code === 'FIELD_TUNABLE_CROSS_NODE'));
  assert.ok(blindCheck.warnings.some(w => w.code === 'TUNABLE_NODE_NO_VISUAL_OUTPUT'));

  // 6) Dynamic instanceId prefix (crystal-01_*) anchors EVERY overlay to its exact checkId (zero null checkIds!)
  const dynProj = padcProjectFixture();
  dynProj.algorithmRuns[0].result.measurements = [
    {instanceId: 'crystal-01', pad: 'padA', side: 'right', radius_px: 38.0, center_to_top_px: 75.0, center_to_side_px: 79.0},
    {instanceId: 'crystal-01', pad: 'padC', normal_distance_px: 35.0, source: 'estimated_dark_ridge'},
  ];
  dynProj.algorithmRuns[0].structuredLayers = [{
    id: 'overlay',
    imageId: 'img-1',
    objects: [
      {id: 'crystal-01_rim', instanceId: 'crystal-01', type: 'polyline', geometry: {points: [{x: 100, y: 100}, {x: 300, y: 100}, {x: 300, y: 300}]}},
      {id: 'crystal-01_padA', instanceId: 'crystal-01', type: 'polyline', geometry: {points: [{x: 200, y: 150}, {x: 220, y: 150}, {x: 220, y: 170}]}},
      {id: 'crystal-01_padA_center_top', instanceId: 'crystal-01', type: 'measurement', geometry: {points: [{x: 210, y: 160}, {x: 210, y: 100}]}},
      {id: 'crystal-01_padA_center_right', instanceId: 'crystal-01', type: 'measurement', geometry: {points: [{x: 210, y: 160}, {x: 300, y: 160}]}},
      {id: 'crystal-01_normal', instanceId: 'crystal-01', type: 'measurement', geometry: {points: [{x: 200, y: 265}, {x: 200, y: 300}]}},
    ],
  }];
  const dynBundle = compileFactoryBundle(dynProj);
  assert.equal(dynBundle.contracts.lintIssues.filter(i => i.code === 'MEASUREMENT_EVIDENCE_INVALID').length, 2);
  assert.equal(dynBundle.goldenSamples[0].overlays.every(o => Boolean(o.checkId)), true);
  assert.equal(dynBundle.goldenSamples[0].overlays.find(o => o.id === 'crystal-01_padA').checkId, 'chk_glue_radius');
  assert.equal(dynBundle.goldenSamples[0].overlays.find(o => o.id === 'crystal-01_padA_center_top').role, 'measurement');
});

test('wysiwyg canvas preserves context overlays and badges alongside verified measurementEvidence, and binds center_to_rim + segment guide', async t => {
  const {resolveParameterGuide} = await import('../src/factory/parameter-guide.js');
  const {WysiwygCanvas} = await import('../src/factory/wysiwyg-canvas.js');
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<!doctype html><html><body><div id="mount"></div></body></html>');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = window.document;
  globalThis.window = window;
  t.after(() => { globalThis.document = prevDoc; globalThis.window = prevWin; window.close(); });

  // 1) segment parameter guide resolves a built-in SVG diagram
  const segGuide = resolveParameterGuide({pipeline: {nodes: []}, contracts: {tunableParams: []}}, {
    id: 'chk_seg', nodeId: 'n1', measurementMetricId: 'span', measurementGeometry: 'segment',
  });
  assert.ok(segGuide && segGuide.drawing.includes('<svg'));

  // 2) dots.rows with center_to_rim binds chk_glue_top & chk_glue_side with normal-segment + sourceGeometry
  const proj = padcProjectFixture();
  proj.algorithmRuns.push({
    runId: 'run-glue-1',
    schemeNodeId: 'glue',
    imageId: 'img-1',
    status: 'SUCCEEDED',
    sourceBinding: {images: [{imageId: 'img-1'}]},
    artifacts: [{
      id: 'dots',
      type: 'json',
      data: {
        unit: 'μm',
        rows: [
          {
            instanceId: 'left',
            pad: 'padA',
            measured: true,
            center_xy: [210, 160],
            equivalent_radius_px: 38.0,
            equivalent_radius_um: 76.0,
            outline_xy: Array.from({length: 36}, (_, i) => {
              const polyR = 38.0 / Math.sqrt((36 * Math.sin((2 * Math.PI) / 36)) / (2 * Math.PI));
              const a = (i / 36) * Math.PI * 2;
              return [Number((210 + polyR * Math.cos(a)).toFixed(2)), Number((160 + polyR * Math.sin(a)).toFixed(2))];
            }),
            center_to_rim: {
              top: {distance_um: 144.0, endpoints_xy: [[210, 160], [210, 88]], fitted_line_xy: [[140, 88], [280, 88]]},
              right: {distance_um: 156.0, endpoints_xy: [[210, 160], [288, 160]], fitted_line_xy: [[288, 90], [288, 230]]},
            },
          },
        ],
      },
    }],
  });
  const bundle = compileFactoryBundle(proj);
  const topChk = bundle.contracts.output.checks.find(c => c.id === 'chk_glue_top');
  const sideChk = bundle.contracts.output.checks.find(c => c.id === 'chk_glue_side');
  assert.equal(topChk.measurementMetricId, 'center-to-top');
  assert.equal(sideChk.measurementMetricId, 'center-to-side');
  const sample = bundle.goldenSamples[0];
  const topRow = sample.valuesByCheck.chk_glue_top.find(r => r.objectId === 'left' && r.targetId === 'padA');
  assert.equal(topRow.measurementEvidence?.kind, 'normal-segment');
  assert.equal(topRow.measurementEvidence?.sourceGeometry?.points?.length, 2);

  // 3) _paintFrame paints BOTH verified measurementEvidence AND context overlays + value badges (no early return wipe!)
  const ops = [];
  const fakeCtx = new Proxy({
    save() {}, restore() {}, setTransform() {}, clearRect() {},
    beginPath() { ops.push('beginPath'); },
    moveTo() {}, lineTo() {}, closePath() {},
    arc() { ops.push('arc'); },
    stroke() { ops.push('stroke'); },
    fill() { ops.push('fill'); },
    fillRect() {}, strokeRect() {}, rect() {}, drawImage() {}, setLineDash() {}, roundRect() {},
    fillText(txt) { ops.push(`text:${txt}`); },
    measureText: txt => ({width: String(txt).length * 7}),
  }, {
    set(target, key, val) { target[key] = val; return true; },
  });

  window.HTMLCanvasElement.prototype.getContext = () => fakeCtx;
  const mount = document.getElementById('mount');
  const canvas = new WysiwygCanvas(mount, {mode: 'setup', onSelectCheck: () => {}});
  canvas.canvas.width = 800;
  canvas.canvas.height = 600;
  canvas.imgWidth = 2448;
  canvas.imgHeight = 2048;
  canvas.sample = sample;
  canvas.evaluation = evaluateSample(bundle, sample);
  canvas.selectedCheckId = 'chk_glue_radius';
  canvas.focusWorkpieceId = 'left';
  canvas._paintFrame(fakeCtx, 800, 600);

  // Circle rendered (`arc`), radius label `R` rendered, AND sibling/context overlays kept (NOT wiped by early return!)
  assert.ok(ops.includes('arc'));
  assert.ok(ops.some(op => op === 'text:R'));
  assert.ok(ops.some(op => op.startsWith('text:') && op.includes('76')));
  assert.ok(ops.filter(op => op === 'stroke').length >= 6);
});

test('lintFactoryBundle flags raw technical jargon in field-facing titles, parameter labels, and category names', () => {
  const cleanBundle = compileFactoryBundle(padcProjectFixture());
  assert.equal(cleanBundle.contracts.lintIssues.filter(i => i.code === 'FIELD_LABEL_TECHNICAL_LEAK').length, 0);

  const leaky = JSON.parse(JSON.stringify(cleanBundle));
  leaky.contracts.output.checks[0].title = 'chk_glue_top · py-fe-glue-real';
  leaky.contracts.tunableParams[0].label = 'rim.rim_gray_level';
  leaky.contracts.classification = {categories: [{id: 'ng1', label: 'BLOCKED_UPSTREAM'}]};
  const issues = lintFactoryBundle(leaky).filter(i => i.code === 'FIELD_LABEL_TECHNICAL_LEAK');
  assert.equal(issues.length, 3);
  assert.ok(issues.some(i => i.path.includes('.title')));
  assert.ok(issues.some(i => i.path.includes('.label') && i.path.includes('tunableParams')));
  assert.ok(issues.some(i => i.path.includes('categories')));

  // Alarm catalog stays concise and never dumps raw Studio algorithm prose or BLOCKED_UPSTREAM into operator cards
  const verboseProj = padcProjectFixture();
  verboseProj.understanding.current.content.nuisanceFactors = [{
    id: 'n1',
    name: 'padB 下方电极凸片与「非胶点」窄暗带（#10）',
    description: '位于 padB 胶点正下方的亮色电极凸片，通过 separate_electrode_tab 检测谷值，x∈(0.12,0.88)，rim_gray_level=150',
    state: 'known',
    sourceIds: ['s1'],
  }];
  const verboseBundle = compileFactoryBundle(verboseProj);
  const v003 = verboseBundle.contracts.alarmCatalog.find(a => a.code === 'V-STOP-003');
  assert.ok(v003);
  assert.doesNotMatch(v003.description, /BLOCKED_UPSTREAM/);
  assert.ok(v003.probableCauses.every(c => c.length <= 24 && !/separate_electrode_tab|rim_gray_level/.test(c)));
  assert.ok(v003.operatorSteps.every(s => !/黄金集自检/.test(s)));
});

test('field description sanitizer + FIELD_DESC_STUDIO_LEAK lint block Studio canvas/math/code prose across all projects', () => {
  const studioEssay = '物理单位：μm（已确认像素当量 2 μm/px；当前代码暂输出 px）。由修正后胶点轮廓的面积矩质心向 Kovar 上内缘直边 Huber 拟合线（局部 x ∈ (0.12, 0.88)、y < 0.10，对应画布 #11、#12）作正交投影的欧氏距离。参考图实测 72.08–77.16 px（144.16–154.32 μm；中间 padA 72.08 px / 144.16 μm，画布 #12 约 71.67 px / 143.34 μm）。当前暂无公差要求。';

  // 1) Generic distillation without any domain fallback works on arbitrary future projects
  assert.ok(findStudioJargonInDescription(studioEssay));
  const distilled = sanitizeFieldDescription(studioEssay);
  assert.ok(distilled.length > 8 && distilled.length <= 65, `unexpected distilled: ${distilled}`);
  assert.equal(findStudioJargonInDescription(distilled), null);
  assert.doesNotMatch(distilled, /画布|#|Huber|x\s*∈|当前代码|参考图实测|当前暂无公差/);

  // 2) Generic non-padC project compiling ontology quantities auto-sanitizes & preserves studioDescription
  const genericProj = {
    name: 'generic-connector',
    activeId: 'img1',
    images: [{id: 'img1', name: 'connector.bmp', width: 640, height: 480}],
    understanding: {
      revision: 1,
      current: {
        content: {
          goal: '检测连接器插针间距',
          quantities: [{
            id: 'qty_pin_pitch',
            name: '插针中心距',
            unit: 'μm',
            description: studioEssay,
            state: 'known',
            sourceIds: ['s1'],
          }],
        },
      },
    },
    schemes: [{
      id: 's1',
      name: 'default',
      nodes: [{id: 'measure', title: '插针量测', params: {}}],
      edges: [],
    }],
    algorithmRuns: [],
  };
  const genericBundle = compileFactoryBundle(genericProj);
  const pinChk = genericBundle.contracts.output.checks.find(c => c.id === 'chk_qty_pin_pitch');
  assert.ok(pinChk);
  assert.equal(findStudioJargonInDescription(pinChk.description), null);
  assert.equal(pinChk.studioDescription, studioEssay);
  assert.equal(genericBundle.contracts.lintIssues.filter(i => i.code === 'FIELD_DESC_STUDIO_LEAK').length, 0);

  // 3) PadC project (synthetic + real archive when provided) compiles clean descriptions with zero studio leaks
  const padcProj = padcProjectFixture();
  padcProj.understanding.current.content.quantities = [{
    id: 'qty_glue_center_to_top',
    name: '胶点质心至上内缘垂距',
    description: studioEssay,
    state: 'known',
    sourceIds: ['s1'],
  }];
  const padcBundle = compileFactoryBundle(padcProj);
  const topChk = padcBundle.contracts.output.checks.find(c => c.id === 'chk_glue_top');
  assert.ok(topChk);
  assert.equal(topChk.description, '测量导电胶点质心到上内缘直边的垂直距离。');
  assert.equal(topChk.studioDescription, studioEssay);
  assert.equal(padcBundle.contracts.lintIssues.filter(i => i.code === 'FIELD_DESC_STUDIO_LEAK').length, 0);

  if (padcQaProject && fs.existsSync(path.join(padcQaProject, 'manifest.agentcv.json'))) {
    const manifest = JSON.parse(fs.readFileSync(path.join(padcQaProject, 'manifest.agentcv.json'), 'utf8'));
    const realBundle = compileFactoryBundle(manifest.project);
    for (const chk of realBundle.contracts.output.checks) {
      assert.equal(findStudioJargonInDescription(chk.description), null, `leaky check ${chk.id}: ${chk.description}`);
      assert.doesNotMatch(chk.description, /画布\s*#|Huber|x\s*∈|当前代码|参考图实测|0\.\.N|BLOCKED_UPSTREAM/);
    }
    assert.equal(realBundle.contracts.lintIssues.filter(i => i.code === 'FIELD_DESC_STUDIO_LEAK').length, 0);
  }

  // 4) lintFactoryBundle flags raw un-sanitized Studio essays in both check.description and tunable.tuningHint
  const leaky = JSON.parse(JSON.stringify(padcBundle));
  leaky.contracts.output.checks[0].description = studioEssay;
  leaky.contracts.tunableParams[0].tuningHint = '对应画布 #14，局部 x ∈ (0.12, 0.88)，当前代码暂输出 px';
  const descLeaks = lintFactoryBundle(leaky).filter(i => i.code === 'FIELD_DESC_STUDIO_LEAK');
  assert.equal(descLeaks.length, 2);
  assert.ok(descLeaks.some(i => i.path.endsWith('.description')));
  assert.ok(descLeaks.some(i => i.path.endsWith('.tuningHint')));

  // 5) Runtime HMI defense-in-depth sanitizes legacy saved bundles & tucks raw Studio prose inside collapsed diagnostics
  const require = createRequire(import.meta.url);
  const {JSDOM} = require('../../qa/node_modules/jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  try {
    const legacyBundle = JSON.parse(JSON.stringify(padcBundle));
    const legacyTop = legacyBundle.contracts.output.checks.find(c => c.id === 'chk_glue_top');
    legacyTop.description = studioEssay;
    delete legacyTop.studioDescription;
    const hmi = new FactoryRuntimeHmi(dom.window.document.getElementById('host'), {
      bundle: legacyBundle,
      initialTab: 'setup',
      previewMode: true,
    });
    hmi.selectedCheckId = 'chk_glue_top';
    hmi.setupDetailOpen = true;
    hmi.renderSetupRight();
    const visibleSpec = dom.window.document.querySelector('.fh-check-desc')?.textContent || '';
    assert.ok(visibleSpec.startsWith('规格说明：'));
    assert.doesNotMatch(visibleSpec, /画布|#|Huber|x\s*∈|当前代码|参考图实测/);
    const diagText = dom.window.document.querySelector('.fh-diag-details')?.textContent || '';
    assert.match(diagText, /研发规格原文/);
    assert.match(diagText, /画布 #11/);
    hmi.destroy();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    globalThis.ResizeObserver = prevResizeObserver;
    dom.window.close();
  }
});

test('WysiwygCanvas auto-maximizes when revealed from hidden 0x0 viewport without overriding manual zoom', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const {window} = new JSDOM('<!doctype html><html><body></body></html>');
  const prevDocument = globalThis.document;
  globalThis.document = window.document;
  t.after(() => {
    window.close();
    globalThis.document = prevDocument;
  });

  const view = new WysiwygCanvas({mode: 'setup'});
  t.after(() => view.destroy());

  // 1) Initial setData while Setup pane is hidden (0x0 rect): must defer real fit via _pendingViewportSync
  let rect = {width: 0, height: 0};
  view.root.getBoundingClientRect = () => rect;
  view.setData({sample: {id: 's1', width: 1280, height: 1024, imageUrl: null, overlays: []}, evaluation: null});
  assert.equal(view._pendingViewportSync, true);

  // 2) Pane becomes visible at 1100x800: render() immediately refits to fill real viewport centered
  rect = {width: 1100, height: 800};
  view.render();
  assert.equal(view._pendingViewportSync, false);
  const expectedScale = Math.min((1100 - 40) / 1280, (800 - 40) / 1024);
  assert.ok(Math.abs(view.camera.scale - expectedScale) < 1e-4, `expected scale ${expectedScale}, got ${view.camera.scale}`);
  const expectedTx = (1100 - 1280 * expectedScale) / 2;
  const expectedTy = (800 - 1024 * expectedScale) / 2;
  assert.ok(Math.abs(view.camera.tx - expectedTx) < 0.5);
  assert.ok(Math.abs(view.camera.ty - expectedTy) < 0.5);

  // 3) Window resize while in fit mode keeps image maximized
  rect = {width: 1400, height: 960};
  view.render();
  const largerScale = Math.min((1400 - 40) / 1280, (960 - 40) / 1024);
  assert.ok(Math.abs(view.camera.scale - largerScale) < 1e-4);

  // 4) Manual zoom switches to manual mode so later resize does not override user zoom
  view.zoomBy(1.5);
  const manualScale = view.camera.scale;
  rect = {width: 1200, height: 860};
  view.render();
  assert.equal(view.camera.scale, manualScale);
});

test('Main Monitor NG Pareto handles 12 defect classes via 100% stacked bar, Top-3 + rest rollup, long-tail pin, and paginated modal', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    globalThis.ResizeObserver = prevResizeObserver;
    dom.window.close();
  });

  const bundle = compileFactoryBundle(padcProjectFixture());
  const host = dom.window.document.getElementById('host');
  const hmi = new FactoryRuntimeHmi(host, {bundle, initialTab: 'monitor', previewMode: true});
  t.after(() => hmi.destroy());

  // Seed 12 defect classes with total 50 NG items
  const counts = [16, 10, 6, 4, 3, 3, 2, 2, 1, 1, 1, 1];
  hmi.shiftStats.ng = 50;
  hmi.shiftStats.ngByReason = new Map(counts.map((c, idx) => [
    `def_${idx + 1}`,
    {id: `def_${idx + 1}`, label: `瑕疵类型${idx + 1}`, count: c, sampleIdx: 0},
  ]));
  // Simulate current workpiece hitting rank #10 long-tail defect
  hmi._primaryDefectTag = () => ({id: 'def_10', label: '瑕疵类型10'});
  hmi.renderMonitor();

  // Stacked distribution bar renders 4 segments (3 visible + 1 other)
  assert.equal(host.querySelectorAll('.fh-pane-monitor .fh-pareto-seg').length, 4);
  // Fixed 4 rows in monitor panel: pinned current long-tail + Top-2 + "其余 9 类瑕疵"
  const rows = [...host.querySelectorAll('.fh-pane-monitor .fh-pareto-row')];
  assert.equal(rows.length, 4);
  assert.match(rows[0].textContent, /瑕疵类型10/);
  assert.match(rows[0].textContent, /当前·长尾/);
  assert.match(rows[1].textContent, /瑕疵类型1/);
  assert.match(rows[2].textContent, /瑕疵类型2/);
  const otherBtn = host.querySelector('.fh-pane-monitor .fh-pareto-other-row');
  assert.ok(otherBtn);
  assert.match(otherBtn.textContent, /其余 9 类瑕疵/);

  // Clicking "其余 9 类瑕疵" opens full-screen paginated Pareto modal (6 classes/page across 2 pages)
  otherBtn.click();
  const modal = host.querySelector('.fh-pareto-modal');
  assert.ok(modal);
  assert.match(modal.textContent, /共 12 类 · 50 件/);
  assert.equal(modal.querySelectorAll('.fh-pareto-modal-row').length, 6);
  assert.match(modal.querySelector('.fh-pareto-modal-cum').textContent, /累计 32%/);

  // Page 2 shows ranks #7..#12 with cumulative reaching 100%
  const nextBtn = [...modal.querySelectorAll('.fh-page-btn')].find(b => b.textContent.includes('下一页'));
  assert.ok(nextBtn && !nextBtn.disabled);
  nextBtn.click();
  const page2Rows = [...modal.querySelectorAll('.fh-pareto-modal-row')];
  assert.equal(page2Rows.length, 6);
  assert.match(page2Rows.at(-1).textContent, /#12/);
  assert.match(page2Rows.at(-1).textContent, /累计 100%/);
});

test('Release Gate renders N×N confusion matrix (including 10×10) with interactive cell filtering and fullscreen modal', t => {
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    globalThis.ResizeObserver = prevResizeObserver;
    dom.window.close();
  });

  const bundle = compileFactoryBundle(padcProjectFixture());
  // Inject 10 distinct declared classification categories
  bundle.contracts.classification = {
    mode: 'classification',
    categories: Array.from({length: 10}, (_, i) => ({
      id: `CLS_${i + 1}`,
      label: i === 0 ? '正常' : `缺陷${i}`,
      quality: i === 0 ? 'good' : 'bad',
    })),
  };
  const host = dom.window.document.getElementById('host');
  const hmi = new FactoryRuntimeHmi(host, {bundle, initialTab: 'replay', previewMode: true});
  t.after(() => hmi.destroy());

  // 3 synthetic replay samples: #0 stays CLS_1, #1 shifts CLS_2 -> CLS_5, #2 escapes CLS_3 -> CLS_1
  hmi.replayPool = [
    {id: 's0', name: 'sample-ok.bmp'},
    {id: 's1', name: 'sample-shift.bmp'},
    {id: 's2', name: 'sample-escape.bmp'},
  ];
  hmi._evaluate = (sample, cfg) => {
    const isDraft = cfg === hmi.draftConfig;
    const map = {
      s0: isDraft ? {id: 'CLS_1', label: '正常', quality: 'good'} : {id: 'CLS_1', label: '正常', quality: 'good'},
      s1: isDraft ? {id: 'CLS_5', label: '缺陷4', quality: 'bad'} : {id: 'CLS_2', label: '缺陷1', quality: 'bad'},
      s2: isDraft ? {id: 'CLS_1', label: '正常', quality: 'good'} : {id: 'CLS_3', label: '缺陷2', quality: 'bad'},
    };
    const cat = map[sample.id];
    return {
      outcome: cat.quality === 'good' ? 'OK' : 'NG',
      classification: {mode: 'classification'},
      category: cat,
      ngReasons: [],
      checkResults: [],
      alarms: [],
    };
  };
  hmi.replaySubTab = 'gate';
  hmi.renderReplay();

  // Inline 10x10 matrix renders 100 cells in dense mode
  assert.match(host.querySelector('.fh-cm-box-title').textContent, /10×10/);
  assert.equal(host.querySelectorAll('.fh-cm-box .fh-cm-cell').length, 100);
  assert.ok(host.querySelector('.fh-cm-box .fh-cm-grid.is-dense'));

  // Off-diagonal shift cell (CLS_2 -> CLS_5) has count 1 and tone is-shift
  const shiftCell = host.querySelector('.fh-cm-cell[data-from-class="CLS_2"][data-to-class="CLS_5"]');
  assert.ok(shiftCell);
  assert.equal(shiftCell.textContent, '1');
  assert.ok(shiftCell.classList.contains('is-shift'));

  // Off-diagonal escape cell (CLS_3 -> CLS_1) has count 1 and tone is-escape
  const escCell = host.querySelector('.fh-cm-cell[data-from-class="CLS_3"][data-to-class="CLS_1"]');
  assert.ok(escCell);
  assert.equal(escCell.textContent, '1');
  assert.ok(escCell.classList.contains('is-escape'));

  // Clicking shift cell filters right table to ONLY sample-shift.bmp
  shiftCell.click();
  assert.equal(host.querySelectorAll('.fh-gate-table .fh-replay-row').length, 1);
  assert.match(host.querySelector('.fh-gate-table .fh-replay-row').textContent, /sample-shift\.bmp/);
  assert.ok(host.querySelector('.fh-cm-active-chip'));

  // Fullscreen modal renders 100 full cells with legend
  host.querySelector('.fh-cm-expand-btn').click();
  assert.equal(host.querySelectorAll('.fh-cm-modal .fh-cm-cell').length, 100);
  host.querySelector('.fh-cm-modal button').click();

  // Multi-view modes (列表 / 大图 default 6 per page configurable / 超大图 1 per page) + contain CSS check
  const cssSrc = fs.readFileSync(new URL('../src/factory/runtime-hmi.css', import.meta.url), 'utf8');
  assert.match(cssSrc, /\.fh-ng-thumb-img\s*\{[^}]*object-fit:\s*contain/);
  assert.match(cssSrc, /\.fh-light-surface\s+\.fh-cm-active-chip\s*\{[^}]*background:\s*#e0f2fe/);

  hmi.replayMatrixCell = null;
  hmi.replayPool = Array.from({length: 10}, (_, i) => ({id: `s${i}`, name: `sample-${i + 1}.bmp`, imageUrl: 'data:image/png;base64,AA=='}));
  hmi._evaluate = () => ({outcome: 'OK', classification: {mode: 'classification'}, category: {id: 'CLS_1', label: '正常', quality: 'good'}, ngReasons: [], checkResults: [], alarms: []});
  hmi.renderReplay();

  // Default list mode: 7 rows/page
  assert.equal(host.querySelectorAll('.fh-gate-table .fh-replay-row').length, 7);

  // Switch to 大图 mode: default 6 cards/page + configurable page size button
  host.querySelector('[data-view-mode="grid"]').click();
  assert.equal(host.querySelectorAll('.fh-gate-photo-card').length, 6);
  assert.match(host.querySelector('.fh-gate-size-btn').textContent, /每页 6 颗/);

  // Reconfigure 大图 page size to 4 cards/page
  hmi.replayGridPageSize = 4;
  hmi.renderReplay();
  assert.equal(host.querySelectorAll('.fh-gate-photo-card').length, 4);

  // Switch to 超大图 mode: strictly 1 XL card/page across 10 pages
  host.querySelector('[data-view-mode="single"]').click();
  assert.equal(host.querySelectorAll('.fh-gate-xl-card').length, 1);
  assert.match(host.querySelector('.fh-gate-table-panel .fh-page-info').textContent, /第 1 \/ 10 页/);
});

test('machineSpec contract, PLC point-table CSV import, feedback-driven colors, and safety interlocks', t => {
  // 1) Parse standard PLC point-table CSV into normalized machineSpec
  const csv = [
    '类型,ID,名称,控制地址1,控制地址2,反馈地址1,反馈地址2,扩展配置',
    'PLC,plc_main,主控PLC,modbus_tcp,192.168.1.10:502,M100,X10,estopFb=X00',
    '相机,cam_top,顶视相机,MV-CS050,GigE,192.168.1.101,hardware,6500',
    '光源,light_1,环形光,CH1,COM3,180,strobe,',
    '气缸,cyl_clamp,定位夹紧气缸,Y12,Y13,X22,X23,',
    '电磁阀,cyl_blow,NG吹气电磁阀,Y16,,X26,,',
    '电缸,axis_x,X轴载台电缸,M201,D200,D210,M211,range=0..260;unit=mm;上料位:0;拍照位:125.5;下料位:240',
  ].join('\n');
  const parsed = parsePlcPointTableCsv(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.machineSpec.cameras.length, 1);
  assert.equal(parsed.machineSpec.lights.length, 1);
  assert.equal(parsed.machineSpec.cylinders.length, 2);
  assert.equal(parsed.machineSpec.axes.length, 1);
  assert.equal(parsed.machineSpec.axes[0].positions.length, 3);
  assert.equal(parsed.machineSpec.axes[0].positions[1].value, 125.5);

  // 2) Linter catches out-of-range axis positions & dangling interlock references
  const badSpec = createDemoIntegratedStationSpec();
  badSpec.axes[0].positions.push({id: 'bad_p', name: '超限位', value: 999});
  badSpec.cylinders[0].interlockRule = {description: 'bad ref', requiresCylinderId: 'no_such_cyl', requiresState: 'extended'};
  const issues = lintMachineSpec(badSpec);
  assert.ok(issues.some(i => i.code === 'MACHINE_AXIS_POS_OUT_OF_RANGE'));
  assert.ok(issues.some(i => i.code === 'MACHINE_INTERLOCK_DANGLING'));

  // 3) Pure-vision station has zero hardware clutter in topbar / Monitor
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    globalThis.ResizeObserver = prevResizeObserver;
    dom.window.close();
  });

  const bundle = compileFactoryBundle(padcProjectFixture());
  const host = dom.window.document.getElementById('host');
  const hmi = new FactoryRuntimeHmi(host, {bundle, initialTab: 'monitor', previewMode: true});
  t.after(() => hmi.destroy());

  assert.equal(host.querySelector('.fh-hw-led').hidden, true);
  assert.equal(host.querySelector('.fh-init-home-btn'), null);

  // 4) Load integrated station demo hardware (with synchronous feedback latency = 0 for deterministic testing)
  hmi.machine.simulatedLatencyMs = 0;
  hmi._applyMachineSpec(createDemoIntegratedStationSpec('一体机QA'), 'loaded');
  assert.equal(host.querySelector('.fh-hw-led').hidden, false);
  assert.ok(host.querySelector('.fh-init-home-btn'));
  assert.match(host.querySelector('.fh-mon-safety-strip').textContent, /未初始化回原点/);

  // Auto run is blocked until machine initializes / homes
  const autoBtn = host.querySelector('.fh-mon-actions .is-primary');
  autoBtn.click();
  assert.equal(hmi.machineState, 'READY');

  // Execute whole-machine init/home -> homed feedback turns true
  host.querySelector('.fh-init-home-btn').click();
  assert.equal(hmi.machine.plc.homed, true);
  assert.match(host.querySelector('.fh-init-home-btn').textContent, /已初始化/);

  // Switch to 验机 & 运维 -> 设备与机构手动
  host.querySelector('.fh-tab[data-tab="manual"]').click();
  host.querySelector('.fh-pane-manual .fh-sub-tab[data-subtab="hardware"]').click();

  // Interlock check: cyl_press (requires cyl_clamp extended) is disabled initially
  const pressExtBefore = host.querySelector('[data-cyl-id="cyl_press"] [data-action="extend"]');
  assert.equal(pressExtBefore.disabled, true);

  // Extend cyl_clamp -> PLC feedback sets fbExtended=true -> button turns green (is-fb-on) & unlocks cyl_press!
  host.querySelector('[data-cyl-id="cyl_clamp"] [data-action="extend"]').click();
  assert.equal(hmi.machine.cylinders.get('cyl_clamp').fbExtended, true);
  assert.ok(host.querySelector('[data-cyl-id="cyl_clamp"] [data-action="extend"]').classList.contains('is-fb-on'));
  assert.equal(host.querySelector('[data-cyl-id="cyl_press"] [data-action="extend"]').disabled, false);

  // Electric cylinder preset move to 拍照位 (125.5 mm) updates position & highlights at-position
  host.querySelector('[data-hw-tab="axes"]').click();
  host.querySelector('[data-pos-id="pos_cam"]').click();
  assert.equal(hmi.machine.axes.get('axis_x').position, 125.5);
  assert.ok(host.querySelector('[data-pos-id="pos_cam"]').classList.contains('is-at-pos'));

  // AUTO_RUN hard-locks ALL manual hardware controls
  hmi.machineState = 'AUTO_RUN';
  hmi.renderManual();
  assert.equal(host.querySelector('[data-pos-id="pos_cam"]').disabled, true);
  assert.match(host.querySelector('.fh-hw-topbar').textContent, /自动运行态锁定全部手动机构/);
});

test('uncompiled/stale scheme exposes concrete error reason, persistent badge, and one-click quick recompile', async t => {
  const {runDatasetScheme} = await import('../src/workpiece-runner.js');
  const {SessionStore} = await import('../src/v2/session-store.js');

  // 1) Build a valid workpiece scheme bound to understanding v1, then advance understanding to v2 (UNDERSTANDING_STALE)
  const store = new SessionStore();
  store.project.data.understanding = {
    schema: 'agentcv-understanding-1',
    revision: 2,
    current: {
      revision: 2,
      at: '2026-12-12T00:00:00Z',
      content: {
        objects: [{id: 'part', name: '待检工件', state: 'confirmed', note: '已更新描述'}],
        quantities: [{id: 'score', name: '亮带占比', unit: 'ratio', state: 'confirmed'}],
        relations: [],
        defects: [],
        lighting: [],
        questions: [],
      },
    },
    history: [],
    pending: null,
  };
  store.project.data.purposeScheme = {
    schema: 'agentcv-purpose-scheme-2',
    id: 'stale-rebind-test',
    execution: {unit: 'workpiece', inputSlots: [{id: 'primary', required: true}]},
    understanding: {revision: 1, fingerprint: 'meaning-1:old-stale-fp', aboutIds: ['part', 'score']},
    classificationSpec: {
      schema: 'agentcv-classification-spec-1',
      id: 'cls-stale-test',
      provenance: [{type: 'human', status: 'confirmed', ref: 'qa'}],
      categories: [{id: 'OK', label: '合格', quality: 'good'}, {id: 'NG', label: '不良', quality: 'bad'}],
      metrics: [{id: 'score_ok', type: 'boolean'}],
      rules: [
        {id: 'r_ok', priority: 1, categoryId: 'OK', when: {metric: 'score_ok', equals: true}},
        {id: 'r_ng', priority: 2, categoryId: 'NG', when: {metric: 'score_ok', equals: false}},
      ],
      conflicts: {mode: 'priority', priority: ['r_ng', 'r_ok']},
      coverage: {policy: 'exhaustive'},
      missing: {NOT_FOUND: 'NG', MISSING: 'NG', SKIPPED: 'NG'},
      aggregation: {mode: 'priority', priority: ['NG', 'OK']},
      fault: {exit: 'FAULT'},
    },
    metricBindings: [{metric: 'score_ok', nodeId: 'n1', path: 'ok', quantityId: 'score'}],
    operatorGraph: {
      nodes: [{
        id: 'n1',
        title: '检测节点',
        aboutIds: ['part', 'score'],
        code: 'result={"ok": True}',
        parameters: {},
        expected_outputs: [{id: 'res', type: 'evidence', role: 'result', dataContract: {kind: 'json'}, meaning: {aboutIds: ['score'], role: 'measurement'}}],
        documentation: '用于测试本体过期重编。',
        justification: {
          problemStatement: '验证检测含义变更后的快速重编流程',
          reasoning: '最小合规单节点方案',
          acceptanceChecks: [{id: 'chk_res', description: '产物存在', check: {kind: 'artifact', type: 'evidence', id: 'res'}, onFailure: 'UNKNOWN'}],
        },
      }],
      edges: [],
    },
  };

  // runDatasetScheme surfaces the concrete error reason instead of swallowing compilation.errors
  await assert.rejects(
    () => runDatasetScheme(store.project, async () => ({})),
    err => err.code === 'SCHEME_COMPILE_FAILED' && /检测含义已改变/.test(err.message),
  );

  // SessionStore detects uncompiled/stale status + canQuickRebind + ontology conflict count
  const beforeComp = store.getSchemeCompilation({force: true});
  assert.equal(beforeComp.hasScheme, true);
  assert.equal(beforeComp.ok, false);
  assert.equal(beforeComp.canQuickRebind, true);
  assert.match(beforeComp.summary, /检测含义已改变/);
  assert.equal(store.ontologyExceptions().conflict, 1);

  // One-click quickRecompileScheme rebinds to v2 and passes strict compilation
  const recompiled = await store.quickRecompileScheme({save: false});
  assert.equal(recompiled.ok, true);
  assert.equal(recompiled.rebound, true);
  const afterComp = store.getSchemeCompilation({force: true});
  assert.equal(afterComp.ok, true);
  assert.equal(store.project.purposeScheme.understanding.revision, 2);
  assert.equal(store.ontologyExceptions().conflict, 0);

  // 2) FactoryRuntimeHmi surfaces visible topbar badge + Setup HUD quick-compile button and clears after clicking
  const {JSDOM} = createRequire(import.meta.url)('../../qa/node_modules/jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    globalThis.ResizeObserver = prevResizeObserver;
    dom.window.close();
  });

  const bundle = compileFactoryBundle(padcProjectFixture());
  const host = dom.window.document.getElementById('host');
  let quickCompileCalls = 0;
  const hmi = new FactoryRuntimeHmi(host, {
    bundle,
    initialTab: 'setup',
    previewMode: true,
    schemeCompilation: {
      hasScheme: true,
      ok: false,
      canQuickRebind: true,
      summary: '检测含义已改变；旧方案需重新核对及回归',
      errors: [{code: 'UNDERSTANDING_STALE', path: 'understanding.fingerprint', message: '检测含义已改变；旧方案需重新核对及回归'}],
    },
    onQuickCompile: async () => {
      quickCompileCalls += 1;
      return {ok: true, text: '已重新绑定最新本体并编译通过', compilation: {hasScheme: true, ok: true, errors: [], canQuickRebind: false, summary: ''}};
    },
  });
  t.after(() => hmi.destroy());

  const badge = host.querySelector('.fh-compile-badge');
  assert.equal(badge.hidden, false);
  assert.match(badge.textContent, /方案待重编/);
  const hudQuickBtn = host.querySelector('.fh-preview-action-btn');
  assert.ok(hudQuickBtn);
  assert.match(hudQuickBtn.textContent, /一键重新编译/);

  hudQuickBtn.click();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(quickCompileCalls, 1);
  assert.equal(host.querySelector('.fh-compile-badge').hidden, true);
});

test('actionable issue queue resolves ontology open questions in-place, updates exception count, and auto-rebinds scheme', async () => {
  const {SessionStore} = await import('../src/v2/session-store.js');
  const store = new SessionStore();
  store.project.data.understanding = {
    schema: 'agentcv-project-understanding-1',
    revision: 1,
    current: {
      id: 'rev-1',
      revision: 1,
      at: '2026-12-12T00:00:00Z',
      actor: 'human',
      reason: '初始本体',
      content: {
        goal: '验证待决项直接结项与自动重编',
        sources: [{id: 'src-1', kind: 'human', ref: 'init', text: '初始说明'}],
        objects: [{id: 'part', name: '待检工件', description: '主工件', state: 'known', sourceIds: ['src-1']}],
        relations: [],
        quantities: [{id: 'score', name: '亮带占比', description: '亮带占比', unit: 'ratio', subjectIds: ['part'], state: 'known', sourceIds: ['src-1']}],
        defects: [],
        conditions: [],
        questions: [
          {id: 'q_band', name: '焊道宽度范围确认', description: '暂按 5-30px 取样', aboutIds: ['part'], state: 'unresolved', sourceIds: ['src-1']},
          {id: 'q_lot', name: '跨批次复核', description: '换批次复核阈值', aboutIds: ['score'], state: 'assumed', sourceIds: ['src-1']},
        ],
      },
    },
    history: [],
    pending: null,
    observations: [],
    reviews: [],
  };
  store.project.data.purposeScheme = {
    schema: 'agentcv-purpose-scheme-2',
    id: 'actionable-resolve-test',
    execution: {unit: 'workpiece', inputSlots: [{id: 'primary', required: true}]},
    understanding: {revision: 1, fingerprint: 'meaning-1:stale', aboutIds: ['part', 'score']},
    classificationSpec: {
      schema: 'agentcv-classification-spec-1',
      id: 'cls-act-test',
      provenance: [{type: 'human', status: 'confirmed', ref: 'qa'}],
      categories: [{id: 'OK', label: '合格', quality: 'good'}, {id: 'NG', label: '不良', quality: 'bad'}],
      metrics: [{id: 'score_ok', type: 'boolean'}],
      rules: [
        {id: 'r_ok', categoryId: 'OK', when: {metric: 'score_ok', equals: true}},
        {id: 'r_ng', categoryId: 'NG', when: {metric: 'score_ok', equals: false}},
      ],
      conflicts: {mode: 'priority', priority: ['r_ng', 'r_ok']},
      coverage: {policy: 'exhaustive'},
      missing: {NOT_FOUND: 'NG', MISSING: 'NG', SKIPPED: 'NG'},
      aggregation: {mode: 'priority', priority: ['NG', 'OK']},
      fault: {exit: 'FAULT'},
    },
    metricBindings: [{metric: 'score_ok', nodeId: 'n1', path: 'ok', quantityId: 'score'}],
    operatorGraph: {
      nodes: [{
        id: 'n1',
        title: '检测节点',
        aboutIds: ['part', 'score'],
        code: 'result={"ok": True}',
        parameters: {},
        expected_outputs: [{id: 'res', type: 'evidence', role: 'result', dataContract: {kind: 'json'}, meaning: {aboutIds: ['score'], role: 'measurement'}}],
        documentation: '用于测试直接结项。',
        justification: {
          problemStatement: '验证待决项直接结项',
          reasoning: '最小合规单节点',
          acceptanceChecks: [{id: 'chk_res', description: '产物存在', check: {kind: 'artifact', type: 'evidence', id: 'res'}, onFailure: 'UNKNOWN'}],
        },
      }],
      edges: [],
    },
  };

  const before = store.getActionableIssues();
  assert.equal(before.conflicts.length, 1);
  assert.equal(before.conflicts[0].canQuickRebind, true);
  assert.equal(before.unsettled.length, 2);
  assert.equal(before.total, 3);

  // Resolving q_band with an explicit conclusion commits human revision, drops unsettled to 1, and auto-rebinds the stale scheme!
  const r1 = await store.resolveOntologyEntry('q_band', {decision: 'known', note: '维持 5-30px 焊道取样区间', save: false});
  assert.equal(r1.ok, true);
  assert.equal(r1.rebound, true);
  const mid = store.getActionableIssues();
  assert.equal(mid.conflicts.length, 0);
  assert.equal(mid.unsettled.length, 1);
  assert.equal(mid.unsettled[0].id, 'q_lot');
  assert.equal(store.getSchemeCompilation({force: true}).ok, true);

  // Resolving the remaining q_lot clears all exceptions to 0
  const r2 = await store.resolveOntologyEntry('q_lot', {decision: 'known', save: false});
  assert.equal(r2.ok, true);
  const after = store.getActionableIssues();
  assert.equal(after.total, 0);
  assert.equal(store.ontologyExceptions().total, 0);
  assert.equal(store.getSchemeCompilation({force: true}).ok, true);
});
