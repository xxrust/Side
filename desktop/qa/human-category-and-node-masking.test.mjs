import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {Workspace} from '../src/workspace.js';
import {validateProjectScheme} from '../src/scheme-validation.js';
import {buildCurrentSchemeFlow} from '../src/current-scheme-flow.js';
import {flowExecutionState} from '../src/flow-node-presentation.js';
import {scheduleWorkpieceNodes} from '../src/workpiece-node-scheduler.js';
import {workpieceObservations} from '../src/workpiece-runner.js';
import {classifyWorkpiece} from '../src/classification-spec.js';
import {projectSchemeStatus} from '../src/purpose-project-status.js';
import {releaseReadiness} from '../src/release-lifecycle.js';
import {parseTimingAnswerMs} from '../src/canvas-consultations.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';
const {createHarness} = createRequire(import.meta.url)('./workflow-ui-harness.cjs');

const rationale = artifactId => ({
  tool: {reason: '测试验证算子依据', expectedEvidence: [{kind: 'artifact', type: 'image', id: artifactId}]},
  parameters: [],
  boundaries: [{condition: '需有影像产物', check: {kind: 'artifact', type: 'image', id: artifactId}, onFailure: 'UNKNOWN'}],
});

function createThreeCategoryProject({includeUnweldExit = false, maskUnweldNode = false} = {}) {
  const p = new Workspace();
  p.data.images = [
    {
      id: 'img-good',
      name: '10_2.bmp',
      width: 1280,
      height: 1024,
      sha256: 'a'.repeat(64),
      contentSha256: 'a'.repeat(64),
      sourceMeaning: {actor: 'human', fields: {quality: 'OK'}, relativePath: '良品/10_2.bmp'},
      expected: {
        categoryIds: ['GOOD'],
        categoryQuality: 'good',
        source: 'human',
        provenance: {type: 'human', status: 'confirmed', ref: 'human-good'},
      },
    },
    {
      id: 'img-skew',
      name: '歪斜_01.bmp',
      width: 1280,
      height: 1024,
      sha256: 'b'.repeat(64),
      contentSha256: 'b'.repeat(64),
      sourceMeaning: {actor: 'human', fields: {defectLabels: ['歪斜']}, relativePath: '歪斜/歪斜_01.bmp'},
      expected: {
        categoryIds: ['SKEW'],
        categoryQuality: 'bad',
        source: 'human',
        provenance: {type: 'human', status: 'confirmed', ref: 'human-skew'},
      },
    },
    {
      id: 'img-unweld',
      name: '未焊_01.bmp',
      width: 1280,
      height: 1024,
      sha256: 'c'.repeat(64),
      contentSha256: 'c'.repeat(64),
      sourceMeaning: {actor: 'human', fields: {category: '未焊'}, relativePath: '未焊/未焊_01.bmp'},
      expected: {},
    },
  ];
  p.data.visualInquiry = {
    boards: [{
      id: 'board-1',
      items: [],
      projectSpaces: {
        sources: [{id: 'src-1', title: '测试图集', imageIds: ['img-good', 'img-skew', 'img-unweld']}],
      },
    }],
  };

  const categories = [
    {id: 'GOOD', label: '良品', quality: 'good', evidence: [{nodeId: 'objects', artifactId: 'overlay', label: '几何叠图'}]},
    {id: 'SKEW', label: '歪斜', quality: 'bad', evidence: [{nodeId: 'objects', artifactId: 'overlay', label: '几何叠图'}]},
    ...(includeUnweldExit ? [{id: 'UNWELD', label: '未焊', quality: 'bad', evidence: [{nodeId: 'unweld_analysis', artifactId: 'unweld_output', label: '未焊带分析输出'}]}] : []),
    {id: 'UNKNOWN', label: '待定', quality: 'undetermined', evidence: [{nodeId: 'objects', artifactId: 'overlay', label: '几何叠图'}]},
  ];
  const metrics = [
    {id: 'skewSupported', type: 'boolean'},
    {id: 'containedSupported', type: 'boolean'},
    ...(includeUnweldExit ? [{id: 'unweldSupported', type: 'boolean'}] : []),
  ];
  const rules = [
    {id: 'overhang', categoryId: 'SKEW', defectLabels: ['歪斜'], when: {metric: 'skewSupported', equals: true}},
    ...(includeUnweldExit ? [{id: 'unweld', categoryId: 'UNWELD', defectLabels: ['未焊'], when: {metric: 'unweldSupported', equals: true}}] : []),
    {
      id: 'containment',
      categoryId: 'GOOD',
      when: {
        all: [
          {metric: 'skewSupported', equals: false},
          ...(includeUnweldExit ? [{metric: 'unweldSupported', equals: false}] : []),
          {metric: 'containedSupported', equals: true},
        ],
      },
    },
  ];

  p.data.purposeScheme = {
    id: 'lid-three-class-scheme',
    execution: {unit: 'workpiece', dataContracts: 'legacy', inputSlots: [{id: 'image', required: true}]},
    classificationSpec: {
      schema: 'agentcv-classification-spec-1',
      id: 'lid-three-class-spec',
      provenance: [{type: 'human', status: 'confirmed', ref: 'human-3-classes'}],
      categories,
      metrics,
      rules,
      coverage: {policy: 'fallback', fallbackCategoryId: 'UNKNOWN'},
      missing: {NOT_FOUND: 'UNKNOWN', MISSING: 'UNKNOWN', SKIPPED: 'UNKNOWN'},
      conflicts: {mode: 'priority', priority: rules.map(r => r.id)},
      aggregation: {mode: 'priority', priority: ['UNKNOWN', 'SKEW', ...(includeUnweldExit ? ['UNWELD'] : []), 'GOOD']},
      fault: {exit: 'FAULT'},
    },
    operatorGraph: {
      nodes: [
        {
          id: 'objects',
          title: '歪斜与包含分析',
          code: 'result={"valid":True,"skewSupported":False,"containedSupported":True}',
          expected_outputs: [{id: 'overlay', type: 'image', role: 'result'}],
          justification: rationale('overlay'),
        },
        {
          id: 'unweld_analysis',
          title: '未焊带分析',
          ...(maskUnweldNode ? {disabled: true} : {}),
          code: 'result={"valid":True,"unweldSupported":False}',
          expected_outputs: [{id: 'unweld_output', type: 'image', role: 'result'}],
          justification: rationale('unweld_output'),
        },
      ],
      edges: [],
    },
    metricBindings: [
      {metric: 'skewSupported', nodeId: 'objects', path: 'skewSupported'},
      {metric: 'containedSupported', nodeId: 'objects', path: 'containedSupported'},
      ...(includeUnweldExit ? [{metric: 'unweldSupported', nodeId: 'unweld_analysis', path: 'unweldSupported'}] : []),
    ],
  };
  return p;
}

test('scheme missing human-annotated NG category exit (未焊) is rejected by validation and compilation', () => {
  const p = createThreeCategoryProject({includeUnweldExit: false});
  const validation = validateProjectScheme(p, p.purposeScheme);
  assert.equal(validation.ok, false);
  const missingIssue = validation.errors.find(e => e.code === 'HUMAN_CATEGORY_EXIT_MISSING');
  assert.ok(missingIssue, 'must emit HUMAN_CATEGORY_EXIT_MISSING when 未焊 is absent from classificationSpec.categories');
  assert.match(missingIssue.message, /未焊/);
  assert.equal(projectSchemeStatus(p).compilation.status, 'FAIL');
  assert.equal(projectSchemeStatus(p).delivery.state, 'COMPILATION_BLOCKED');
});

test('declaring all human-annotated categories while masking a test node (变灰) passes compilation, preserves all flowchart exits, and skips the masked node during execution', async () => {
  const p = createThreeCategoryProject({includeUnweldExit: true, maskUnweldNode: false});
  assert.equal(validateProjectScheme(p, p.purposeScheme).ok, true);

  // Toggle node masking via Workspace API
  const masked = p.setFlowNodeDisabled('unweld_analysis', true);
  assert.equal(masked.disabled, true);
  assert.equal(masked.changed, true);
  assert.equal(validateProjectScheme(p, p.purposeScheme).ok, true, 'masked node keeps declared category exits valid');

  // Flowchart must retain the 未焊 exit AND mark unweld_analysis as DISABLED (grayed out)
  const schemeFlow = buildCurrentSchemeFlow(p);
  assert.equal(schemeFlow.available, true);
  const unweldExit = schemeFlow.flow.nodes.find(n => n.id === 'scheme::category:UNWELD');
  assert.ok(unweldExit, 'flowchart must include the 未焊 (UNWELD) category exit node');
  assert.equal(unweldExit.title, '未焊');

  const unweldNode = schemeFlow.flow.nodes.find(n => n.id === 'scheme::unweld_analysis');
  assert.equal(unweldNode.status, 'DISABLED');
  assert.equal(unweldNode.disabled, true);
  assert.equal(flowExecutionState(unweldNode).key, 'disabled');

  // Cannot mask a category exit node
  assert.throws(() => p.setFlowNodeDisabled('scheme::category:UNWELD', true), /分类出口/);

  // Execute scheduler with unweld_analysis masked: unweld_analysis must not execute,
  // while objects executes and classifies GOOD and SKEW workpieces accurately.
  const executedNodes = [];
  const nodeStates = [];
  const runMap = new Map();
  const runs = [];
  await scheduleWorkpieceNodes({
    nodes: p.purposeScheme.operatorGraph.nodes,
    graph: p.purposeScheme.operatorGraph,
    nodeStates,
    runMap,
    runs,
    recordNodeState: s => nodeStates.push(s),
    execute: async node => {
      executedNodes.push(node.id);
      return {
        runId: 'run-' + node.id,
        schemeNodeId: node.id,
        status: 'SUCCEEDED',
        execution: {status: 'COMPLETED'},
        result: {valid: true, skewSupported: false, containedSupported: true},
        artifacts: [],
      };
    },
  });

  assert.deepEqual(executedNodes, ['objects'], 'disabled node must not be dispatched');
  const unweldState = nodeStates.find(s => s.nodeId === 'unweld_analysis');
  assert.equal(unweldState.status, 'SKIPPED');
  assert.equal(unweldState.reason, 'NODE_DISABLED');

  const observations = workpieceObservations(p.purposeScheme, nodeStates, runMap);
  assert.equal(observations.find(o => o.metric === 'unweldSupported').status, 'DISABLED');
  const decision = classifyWorkpiece(p.purposeScheme.classificationSpec, observations);
  assert.equal(decision.valid, true);
  assert.equal(decision.categoryId, 'GOOD');

  // Delivery status reflects testing with masked node, and release readiness blocks until unmasked
  assert.equal(projectSchemeStatus(p).delivery.state, 'TESTING_NODE_MASKED');
  const readiness = releaseReadiness(p);
  assert.ok(readiness.errors.some(e => e.code === 'RELEASE_NODE_DISABLED'));

  // Unmask node
  const unmasked = p.setFlowNodeDisabled('unweld_analysis', false);
  assert.equal(unmasked.disabled, false);
  assert.equal(buildCurrentSchemeFlow(p).flow.nodes.find(n => n.id === 'scheme::unweld_analysis').status, 'DECLARED');
});

test('flowchart UI renders masked nodes as grayed-out (state-disabled) and retains all NG exits', async () => {
  const h = await createHarness();
  try {
    await h.api.startupReady;
    const style = h.w.document.createElement('style');
    style.textContent = await readFile(new URL('../src/side-theme.css', import.meta.url), 'utf8');
    h.w.document.head.append(style);
    h.w.document.body.classList.add('side-workbench');

    const p = createThreeCategoryProject({includeUnweldExit: true, maskUnweldNode: true});
    const flow = buildCurrentSchemeFlow(p).flow;
    const map = h.api.inquiryView.programFlow.map;
    await map.update({flow, runId: 'mask-ui-test'});

    const unweldDom = map.main.world.querySelector('[data-program-node="scheme::unweld_analysis"]');
    assert.ok(unweldDom, 'masked node must exist in flowchart SVG');
    assert.equal(unweldDom.dataset.state, 'disabled');
    assert.ok(unweldDom.classList.contains('state-disabled'));
    assert.equal(h.w.getComputedStyle(unweldDom).getPropertyValue('--flow-background').trim(), '#cbd5e1');
    assert.match(unweldDom.textContent, /已屏蔽（测试）/);

    const unweldExitDom = map.main.world.querySelector('[data-program-node="scheme::category:UNWELD"]');
    assert.ok(unweldExitDom, '未焊 NG exit node must exist in flowchart SVG');
    assert.match(unweldExitDom.textContent, /未焊/);
    assert.deepEqual(h.errors, []);
  } finally {
    h.close();
  }
});

test('timing consultation answer (允许耗时500ms) parses and applies cleanly without staying stuck in pending state', () => {
  assert.equal(parseTimingAnswerMs('允许耗时500ms'), 500);
  assert.equal(parseTimingAnswerMs('每张耗时最多 300 毫秒'), 300);
  assert.equal(parseTimingAnswerMs('0.5s'), 500);
  assert.equal(parseTimingAnswerMs('请先核对分类标准'), null);

  const p = createThreeCategoryProject({includeUnweldExit: true, maskUnweldNode: true});
  p.data.visualInquiry = undefined;
  const board = p.ensureProjectCanvas();
  const sourceId = board.projectSpaces.sources[0].id;
  const card = p.addCanvasCard(board.id, {kind: 'consultation', sourceId});
  const saved = p.answerCanvasQuestion(board.id, card.id, {
    questionId: 'TIMING_REQUIREMENT_MISSING',
    answer: '允许耗时500ms',
  });
  const ms = parseTimingAnswerMs(saved.answer);
  assert.equal(ms, 500);

  const applied = p.applyCanvasConsultation({
    boardId: board.id,
    cardId: card.id,
    questionId: 'TIMING_REQUIREMENT_MISSING',
    answerAt: saved.at,
    expectedSchemeFingerprint: schemeFingerprint(p.purposeScheme),
    patch: {'execution.timingRequirement': {maxUnitMs: ms}},
    reason: '依人类待咨询回答直接套用单件允许耗时：' + saved.answer,
  });
  assert.equal(applied.consultations.pendingCount, 0);
  assert.equal(applied.consultations.cards[0].questions[0].status, 'APPLIED');
  assert.equal(p.purposeScheme.execution.timingRequirement.maxUnitMs, 500);
});


