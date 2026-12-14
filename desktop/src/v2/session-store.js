import {contourObjects, structuredOverlay} from './structured-overlay.js';
import {rememberAlias} from './mark-aliases.js';
/**
 * AgentCV v2 Session Command Boundary & Local MCP/CLI Dispatcher.
 *
 * Owns project state, non-destructive L1/L2/L3/L4 visual layers, monotonic #n anchors,
 * presentation routing, and `/command` + MCP tool execution — completely independent of DOM.
 */

import {Channel, invoke, isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {documentationSchema, reviewNodeDocumentation, setNodeDocumentation, validateNodeDocumentation} from '../node-documentation.js';
import {Workspace} from '../workspace.js';
import {decode, decodeBytes} from '../image.js';
import {compactProjectForSave} from '../project-serialization.js';
import {projectSchemeStatus} from '../purpose-project-status.js';
import {understandingState, understandingEntries, proposeUnderstanding, confirmUnderstanding, rejectUnderstanding} from '../project-understanding.js';
import {auditSchemeUnderstanding, bindSchemeUnderstanding} from '../semantic-scheme.js';
import {
  mergeOntologyDraft,
  normalizeFullOntologyContent,
  assertOntologyPayload,
  ONTOLOGY_CONTENT_SCHEMA,
  ONTOLOGY_PATCH_SCHEMA,
  ONTOLOGY_SCHEMA_HINT,
} from './ontology-patch.js';
import {adaptNativePipelineResponse, algorithmExecutionContext, beginCompiledSession, runAlgorithm, runDatasetScheme, runPurposeScheme} from '../algorithm-workspace.js';
import {validateProjectScheme} from '../scheme-validation.js';
import {schemeFingerprint} from '../purpose-compiler.js';
import {runNativeWorkpieceSession} from '../native-workpiece-session.js';
import {scheduleWorkpieceNodes} from '../workpiece-node-scheduler.js';
import {applyParamOverridesToScheme, computeParamOverridesKey} from '../factory/evaluation-engine.js';
import {isWorkpiecePlan} from '../workpiece-plan.js';
import {createInspectionRecords} from '../inspection-records.js';
import {addProjectResource, installProjectResources} from '../project-resources.js';
import {DEFAULT_BATCH_ARTIFACT_RETENTION} from '../artifact-retention.js';
import {activeWorkpieceExecution, workpieceArtifactPixel} from '../workpiece-live-state.js';
import {purposeNodeTitle} from '../purpose-node-presentation.js';
import {extractVectorOverlay} from '../node-output-model.js';
import {createNativeSessionExecutor} from '../native-session-bridge.js';
import {compileFactoryBundle} from '../factory/bundle-contract.js';
import {
  decidePresentation,
  computeBounds,
  isValidGeometry,
  computeTurnVisibility,
  sameImageRef,
  LAYER_KIND,
} from './co-annotation-router.js';
import {
  AnchorAllocator,
  canonicalUri,
  formatQuoteToken,
  planLazyPixelPayload,
  parsePromptReferences,
} from './visual-ref-protocol.js';
import {DatasetActions} from './dataset-actions.js';
import {sampleRunInventory} from './sample-matrix.js';
import {inspectionReport} from './inspection-report.js';
import {IssueBook, issueTools, issueToolCall} from './issue-book.js';
import {layoutFlowchart} from './tui-flowchart.js';

const COMPANION_SCHEMA = 'agentcv-v2-companion-1';
const MAX_COMPANION_BYTES = 8 * 1024 * 1024;
const COMPANION_SAVE_EVENTS = [
  'marks-changed', 'image-selected', 'step-changed', 'presentation-applied',
  'project-loaded', 'codex-session-changed', 'chip-added', 'saved',
];

async function legacyWorkspaceId(path) {
  if (!path) return crypto.randomUUID();
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path)));
  const hex = Array.from(bytes.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

function recentCompanionProjects(projects, limit = 20) {
  return Object.fromEntries(Object.entries(projects || {})
    .filter(([, snapshot]) => snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot))
    .sort(([, a], [, b]) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0))
    .slice(0, limit));
}

function companionImageKeys(images) {
  const nameCounts = new Map();
  for (const {name} of images) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
  return images.map(image => [image, image.name && nameCounts.get(image.name) === 1 ? image.name : image.id]);
}

const preferredStepArtifacts = [
  'overlay', 'unweld_overlay', 'shared_overlay', 'model_view', 'search_view',
  'edge_view', 'details', 'decision_trials', 'unweld_output', 'shared_gray',
];

const runMatchesImage = (run, imageId) => run.workpieceUnit?.imageIds?.includes(imageId) ||
  run.sourceBinding?.images?.some(image => image.imageId === imageId) ||
  run.sourceBinding?.imageId === imageId || run.imageId === imageId;
const unitMatchesImage = (unit, imageId) => unit.imageIds?.includes(imageId) || unit.imageId === imageId;
const categoryOf = record => record.result || record.classification || record;
const nodeWithNoRun = state => ['RUNNING', 'SKIPPED', 'PENDING', 'DECLARED'].includes(state?.status);
const regressionOf = record => record.regression?.status || record.regressionStatus ||
  (typeof record.regression === 'string' ? record.regression : null);
function legacyVerdictRecord(acceptance, imageId) {
  const judgement = acceptance?.judgement?.images?.find(image => image.imageId === imageId);
  if (!judgement) return null;
  const cases = (acceptance.cases || []).filter(row => row.imageId === imageId);
  return {
    imageId,
    categoryId: {OK: '正常', NG: '不良', UNKNOWN: '无法判定'}[judgement.classification],
    quality: {OK: 'good', NG: 'bad'}[judgement.classification],
    regression: cases.some(row => row.status === 'FAIL') ? 'MISMATCH'
      : cases.some(row => row.status === 'PASS') ? 'MATCH' : 'UNLABELLED',
    expected: cases.map(row => row.expected).filter(value => value != null),
    reasons: cases.map(row => row.reason).filter(Boolean),
  };
}

function stepSummary(run, objects) {
  if (!run) return '';
  const result = run.result || {};
  const parts = [];
  if (result.bbox?.length === 4) parts.push(`定位框 ${result.bbox[2]}×${result.bbox[3]} px`);
  if (objects.length) {
    const lidPkg = objects.some(item => /^(lid|pkg)/.test(item.id));
    if (lidPkg) parts.push('lid·pkg 定位');
    parts.push(`${objects.length} 项轮廓`);
  }
  if (Number.isFinite(result.brightFrac)) parts.push(`焊缝亮带 ${(result.brightFrac * 100).toFixed(1)}%`);
  if (Number.isFinite(result.bandMean)) parts.push(`均值 ${result.bandMean.toFixed(1)}`);
  const checks = Array.isArray(result.boundaryChecks) ? result.boundaryChecks : [];
  if (checks.some(check => check.status === 'FAIL')) parts.push('边界 FAIL');
  else if (checks.length && checks.every(check => check.status === 'PASS')) parts.push('边界 PASS');
  const status = result.status || (run.status !== 'SUCCEEDED' ? run.status : null);
  if (status) parts.push(({FAULT: '执行故障', FAILED: '执行失败', TIMEOUT: '执行超时', UNVERIFIED: '待验证', UNKNOWN: '无法判定'})[status] || status);
  if (Number.isFinite(run.durationMs)) parts.push(`${run.durationMs.toFixed(1)} ms`);
  return parts.join(' · ');
}

function uid() {
  return globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function normalizeAgentGeometry(shape) {
  const g = shape.geometry ?? shape;
  const kind = g.kind ?? shape.kind ?? 'rect';
  const point = value => {
    const [x, y] = Array.isArray(value) && value.length === 2 ? value : [value?.x, value?.y];
    return Number.isFinite(x) && Number.isFinite(y) ? {x, y} : null;
  };
  const points = values => Array.isArray(values) ? Array.from(values, point) : null;
  const corners = [[g.x1, g.y1], [g.x2, g.y2]];
  switch (kind) {
    case 'rect': {
      let min, max;
      if (g.min != null || g.max != null) {
        min = point(g.min);
        max = point(g.max);
      } else if (g.bbox != null || g.x != null || g.y != null) {
        const box = g.bbox ?? [g.x, g.y, g.width ?? g.w, g.height ?? g.h];
        if (Array.isArray(box) && box.length === 4 && box.every(Number.isFinite)) {
          const [x, y, w, h] = box;
          min = {x, y};
          max = point([x + w, y + h]);
        }
      } else {
        [min, max] = points(corners);
      }
      if (!min || !max) return {kind};
      return {
        kind,
        ...(g.angleDeg != null && {angleDeg:g.angleDeg}),
        min: {x: Math.min(min.x, max.x), y: Math.min(min.y, max.y)},
        max: {x: Math.max(min.x, max.x), y: Math.max(min.y, max.y)},
      };
    }
    case 'arrow':
    case 'line':
    case 'measure': {
      const ends = points(g.ends ??
        (g.start != null || g.end != null ? [g.start, g.end] : null) ??
        (g.from != null || g.to != null ? [g.from, g.to] : null) ??
        g.points ?? g.vertices ?? corners);
      return kind === 'line' && ends?.length > 2
        ? {kind: 'polyline', vertices: ends}
        : {kind, ends};
    }
    case 'polyline':
    case 'polygon':
      return {kind, vertices: points(g.vertices ?? g.points)};
    case 'point':
      return {kind, p: point(g.p ?? g.point ?? g)};
    case 'circle':
      return {kind, center: point(g.center ?? (g.cx != null || g.cy != null ? [g.cx, g.cy] : g)), r: g.r ?? g.radius};
    default:
      return {kind};
  }
}

const agentPointSchema = {anyOf: [
  {type: 'object', properties: {x: {type: 'number'}, y: {type: 'number'}}, required: ['x', 'y']},
  {type: 'array', items: {type: 'number'}, minItems: 2, maxItems: 2},
]};

const companionToolAnnotations = Object.freeze({
  readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
});

export const V2_MCP_TOOLS = [
  {
    name: 'get_project_context',
    description: '获取当前 AgentCV 项目摘要、活动图像、人类标注列表 (#1, #2...)、方案状态与未决异常。',
    inputSchema: {type: 'object', properties: {}},
  },
  {
    name: 'resolve_visual_ref',
    description: '按引用（如 @roi:未焊_23.bmp#1、#1、@img:未焊_23.bmp 或 image_id）惰性物化干净原图概览、原生分辨率 ROI 切片、多标注并集切片与精确浮点像素坐标。',
    inputSchema: {
      type: 'object',
      properties: {
        refs: {type: 'array', items: {type: 'string'}, description: '一个或多个视觉引用，例如 ["#1", "#2"] 或 ["@roi:未焊_23.bmp#1"]'},
        image_id: {type: 'string', description: '可选图像 ID 或文件名，省略时使用当前活动图'},
      },
    },
  },
  {
    name: 'annotate_overlay',
    description: '在指定原图上添加洋红色 L2 Agent 矢量标注（rect、arrow、line、polyline、polygon、circle、point、measure）或派生对比视图。',
    inputSchema: {
      type: 'object',
      properties: {
        image_id: {type: 'string', description: '目标图像 ID 或文件名（省略为当前图）'},
        turn_id: {type: 'string', description: '回合 ID，用于同图多轮叠层自动退隐与时间旅行'},
        summary: {type: 'string', description: '一句话标注说明'},
        shapes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: {type: 'string'},
              label: {type: 'string'},
              kind: {type: 'string', enum: ['rect', 'arrow', 'line', 'polyline', 'polygon', 'circle', 'point', 'measure']},
              angleDeg: {type:'number', description:'矩形绕中心顺时针旋转的角度；min/max 是旋转前的角点'},
              min: agentPointSchema,
              max: agentPointSchema,
              p: agentPointSchema,
              center: agentPointSchema,
              r: {type: 'number'},
              radius: {type: 'number'},
              cx: {type: 'number'},
              cy: {type: 'number'},
              x: {type: 'number'},
              y: {type: 'number'},
              ends: {type: 'array', items: agentPointSchema},
              vertices: {type: 'array', items: agentPointSchema},
              points: {type: 'array', items: agentPointSchema},
            },
          },
        },
        compare_image_id: {type: 'string', description: '可选第二张对比图 ID 或文件名（触发双栏同步对比）'},
        raster_data_url: {type: 'string', description: '可选派生栅格 data URL（如掩膜/热力图/边缘图）'},
        raster_semantic: {type: 'string', enum: ['binary-mask', 'labels', 'heatmap', 'edge-map', 'enhanced', 'warp']},
        common_grid: {type: 'boolean', description: '派生栅格是否与原图严格同网格恒等映射'},
      },
      required: ['shapes'],
    },
  },
  {
    name: 'focus_viewport',
    description: '在主视觉舞台聚焦指定图像、ROI、历史回合叠加层或双图对比（遵守防抢焦规则）。',
    inputSchema: {
      type: 'object',
      properties: {
        target: {type: 'string', description: '如 [img:未焊_23]、[roi:未焊_23#1]、[overlay:t4]、[diff:未焊_23|正常_05]'},
      },
      required: ['target'],
    },
  },
  {
    name: 'get_ontology',
    description: '读取项目本体规格（当前已确认版本、待人类确认草案 pending、画布人工标注摘要、当前工作语境与未决异常）。修改或提交本体前先调用。',
    inputSchema: {type: 'object', properties: {}},
  },
  {
    name: 'propose_ontology',
    description: '提交或增量更新项目本体草案（对象、空间关系、物理量测、缺陷边界、适用条件、干扰因子、待澄清问题与来源）。提交后进入待确认状态，由人类在 ⌘O 本体视图核对采用，不可代人确认。传 patch 可基于当前/待确认本体增量合并，传 content 可全量替换。',
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false},
    inputSchema: {
      type: 'object',
      properties: {
        reason: {type: 'string', description: '本次提交或修订本体的简明理由'},
        expected_revision: {type: 'integer', minimum: 0, description: '可选，期望基于的已确认版本号；省略时使用当前版本'},
        patch: ONTOLOGY_PATCH_SCHEMA,
        content: ONTOLOGY_CONTENT_SCHEMA,
        content_json: {
          type: 'string',
          description: '兼容字段：完整项目本体的 JSON 字符串',
        },
      },
      required: ['reason'],
    },
  },
  {
    name: 'compile_rust_operator',
    description: '用本机 rustc 编译并检查 Rust 算子源码，返回源码行号诊断或缓存信息。入口为 fn run(ctx: &mut Context) -> Result<(), String>。Prelude 提供 ctx.image / images、param_*、upstream、JsonBuilder、set_result_json、add_boundary_check、save_json_artifact、save_image_gray / bgr、save_layers_json，以及阈值、形态学、连通域、轮廓和距离变换函数。',
    inputSchema: {type: 'object', properties: {code: {type: 'string'}}, required: ['code']},
  },
  {
    name: 'review_node_documentation',
    description: '交付前检查当前方案各节点 L1。列出正文缺失或与摘要相同的节点；指定 node_id 可读回工程师看到的正文、程序与参数，逐项核对选中依据和失效条件。finding 为空仍需内容审阅。',
    inputSchema: {type: 'object', properties: {node_id: {type: 'string'}}},
  },
  {
    name: 'register_documentation_figure',
    description: '保存固定样本的 PNG 工程配图。传入本地生成的 PNG 的 base64 内容，返回正文用的 Markdown 引用。图注应注明来源、步骤与坐标系。',
    annotations: {readOnlyHint:false, destructiveHint:false, idempotentHint:true, openWorldHint:false},
    inputSchema: {type:'object', properties:{name:{type:'string'}, png_base64:{type:'string'}, caption:{type:'string'}}, required:['name','png_base64','caption']},
  },
  {
    name: 'set_node_documentation',
    description: '仅更新当前方案的 L1 设计说明。随后用 review_node_documentation 读回核对。',
    annotations: {readOnlyHint:false, destructiveHint:false, idempotentHint:true, openWorldHint:false},
    inputSchema: {type:'object', properties:{node_id:{type:'string'}, scheme_id:{type:'string'}, documentation:documentationSchema},
      required:['node_id','documentation']},
  },
  {
    name: 'update_scheme_node',
    description: '编辑当前方案内指定算子节点。提供 code 时默认 language: "rust"，Python 作为 fallback 可显式选择 language: "python"。保留未提供字段，并将项目标记为未保存。',
    inputSchema: {
      type: 'object',
      properties: {
        node_id: {type: 'string'},
        language: {type: 'string', enum: ['rust', 'python']},
        code: {type: 'string'},
        parameters: {type: 'object'},
        documentation: documentationSchema,
        title: {type: 'string'},
      },
      required: ['node_id'],
    },
  },
  {
    name: 'run_inspection',
    description: '直接后台运行算法。current 对本图或 image_id 试算，返回分类、逐节点量测值和耗时；dataset 运行全图集并返回统计。在 AgentCV 中执行检测时优先调用此工具。',
    annotations: {readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:false},
    inputSchema: {
      type: 'object',
      properties: {
        scope: {type: 'string', enum: ['current', 'dataset'], default: 'current'},
        image_id: {type:'string', description:'可选，单件试算的工件图像 ID'},
      },
    },
  },
  {
    name: 'get_inspection_result',
    description: '读取一张图最近一次检测的分类和节点量测值，无需重跑。用 node_id 单独查询某个节点。',
    inputSchema: {type:'object', properties:{image_id:{type:'string'}, node_id:{type:'string'}}},
  },
  {
    name: 'save_project',
    description: '将当前工程和实算记录保存至工程包。首次保存需提供新的 .agentcv 绝对路径。',
    annotations: {readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:false},
    inputSchema: {type:'object', properties:{path:{type:'string',description:'仅首次保存使用'}}},
  },
  {
    name: 'open_projection',
    description: '在主舞台按需展开全屏视图（stage / graph / ontology / matrix / history）。',
    inputSchema: {
      type: 'object',
      properties: {
        view: {type: 'string', enum: ['stage', 'graph', 'ontology', 'matrix', 'history']},
      },
      required: ['view'],
    },
  },
  {
    name: 'reload_project',
    description: '从磁盘重新载入当前已打开的 .agentcv 项目（例如在磁盘上修改方案后同步到当前画布），尽量保持当前活动图与 L1 人工标注不丢失。',
    inputSchema: {type: 'object', properties: {}},
  },
].map(tool => ({annotations:companionToolAnnotations, ...tool})).concat(issueTools);

export class SessionStore extends EventTarget {
  constructor() {
    super();
    this.project = new Workspace();
    this.issues = new IssueBook(this);
    this.dataset = new DatasetActions(this);
    this.projectPath = null;
    this.projectTitle = '未命名项目';
    this.project.data.agentWorkspaceId = crypto.randomUUID();
    this.agentCwd = null;
    this.legacyAgentCwd = null;
    this.bridgeScope = crypto.randomUUID();
    this.codexSince = 0;
    this.codexSessionId = null;
    this.companionState = {schema: COMPANION_SCHEMA, lastProjectPath: null, lastCliProfile: null, projects: {}};
    this.companionSaveTimer = null;
    this.companionWrite = Promise.resolve();
    this.projectLoadSequence = 0;
    this.bridgeInfo = null;
    this.cliInfo = null;
    this.busy = false;
    this.directive = null; // null | 'define' | 'implement' | 'verify'

    // Active projection: 'stage' | 'graph' | 'ontology' | 'matrix' | 'history'
    this.projection = 'stage';
    this.projectionFilter = null;
    this.externalPreview = null;
    this.externalPreviewRequest = null;

    // Non-destructive layer state keyed by imageId
    this.allocator = new AnchorAllocator();
    this.humanMarks = new Map(); // imageId -> Mark[]
    this.undoStack = [];
    this.redoStack = [];
    this.agentTurns = new Map(); // imageId -> TurnLayer[]
    this.activeTurnByImage = new Map(); // imageId -> turnId
    this.pinnedTurnIds = new Set();
    this.lastAnnotatedImageId = null;
    this.layerVisibility = {L1: true, L2: true, L3: true, L4: true};

    // Presentation & Anti-Hijack state
    this.navEpoch = 0;
    this.intentEpoch = 0;
    this.presentationSlot = 0;
    this.pinned = false;
    this.layout = {mode: 'IN_PLACE', divider: 0.5, opacity: 0.45, rightImageId: null, raster: null, contactIds: null};
    this.accessory = {kind: 'NONE'};
    this.pendingChips = []; // non-intrusive jump chips
    this.pendingProposals = []; // inline approval items
    this.seenEvents = new Map();
    this.activity = {
      pointerCapture: false,
      geometryDraft: false,
      composition: false,
      promptDirty: false,
      terminalSelection: false,
      pickerOpen: false,
      overlayOpen: false,
      historyInspect: false,
      windowActive: true,
    };
    this.viewportMetrics = {
      visibleSourceRect: null,
      cameraScale: 1,
      paneWidth: 960,
      paneHeight: 720,
    };

    // Decoded image cache (imageId -> HTMLImageElement / ImageBitmap)
    this.decodedCache = new Map();
    this._resetInspection();
    this._wireWorkspaceStorage();
    for (const event of COMPANION_SAVE_EVENTS) {
      this.addEventListener(event, () => this.saveCompanionState());
    }
  }

  _resetInspection() {
    this.activeStepNodeId = null;
    this.activeStepArtifactId = null;
    this.stepCompareOriginal = false;
    this.liveWorkpieceResults = new Map();
    this.archivedStep = null;
    this.runProgress = null;
    this.runAbortController = null;
    this.inspectionCleanView = false;
    this.batchRunSummary = null;
  }

  _wireWorkspaceStorage(project = this.project) {
    if (isTauri()) {
      project.nativePipelineExecute = request => invoke('execute_native_pipeline', {request});
      project.configureImageStore({
        decode,
        decodeBytes,
        readAssetBytes: ref => {
          const {root, ...asset} = ref;
          return invoke('read_workspace_image_bytes', {root, asset});
        },
        readAsset: ref => {
          const {root, ...asset} = ref;
          return invoke('read_workspace_asset', {root, asset});
        },
      });
    } else {
      project.configureImageStore({decode, decodeBytes});
    }
  }

  emitChange(kind = 'change', detail = {}) {
    if (kind === 'project-loaded') this.clearExternalPreview();
    this.dispatchEvent(new CustomEvent(kind, {detail}));
    if (kind !== 'change') {
      this.dispatchEvent(new CustomEvent('change', {detail: {kind, ...detail}}));
    }
  }

  setCodexSessionId(id) {
    const sessionId = typeof id === 'string' && id.trim() ? id.trim() : null;
    if (this.codexSessionId === sessionId) return;
    this.codexSessionId = sessionId;
    this.emitChange('codex-session-changed', {sessionId});
  }

  exportProjectSessionState() {
    const activeImage = this.activeImage();
    const marks = new Map();
    const counters = new Map();
    const turns = new Map();
    const activeTurns = new Map();
    for (const [image, key] of companionImageKeys(this.project.data.images || [])) {
      const count = this.allocator.highWaterFor(this.imageRefOf(image));
      if (count) counters.set(key, count);
      if (this.humanMarks.has(image.id)) marks.set(key, this.humanMarks.get(image.id));
      if (this.agentTurns.has(image.id)) turns.set(key, this.agentTurns.get(image.id));
      if (this.activeTurnByImage.has(image.id)) activeTurns.set(key, this.activeTurnByImage.get(image.id));
    }
    return structuredClone({
      activeImageId: activeImage?.id || null,
      activeImageName: activeImage?.name || null,
      activeStepNodeId: this.activeStepNodeId,
      codexSessionId: this.codexSessionId,
      workspaceId: this.project.data.agentWorkspaceId,
      codexSince: this.codexSince,
      legacyAgentCwd: this.legacyAgentCwd,
      markAliases:this.project.data.markAliases,
      humanMarksByImage: Object.fromEntries(marks),
      allocatorCounters: Object.fromEntries(counters),
      agentTurnsByImage: Object.fromEntries(turns),
      activeTurnByImage: Object.fromEntries(activeTurns),
      savedAt: Date.now(),
    });
  }

  restoreProjectSessionState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    const images = this.project.data.images || [];
    const activeImage = images.find(image => image.id === snapshot.activeImageId) ||
      images.find(image => image.name && image.name === snapshot.activeImageName);
    if (activeImage) this.project.data.activeId = activeImage.id;
    if (snapshot.markAliases) this.project.data.markAliases = structuredClone(snapshot.markAliases);
    const stepId = snapshot.activeStepNodeId;
    this.activeStepNodeId = this.project.purposeScheme?.operatorGraph?.nodes?.some(node => node.id === stepId) ? stepId : null;
    this.activeStepArtifactId = null;
    this.stepCompareOriginal = false;
    this.allocator = new AnchorAllocator();
    this.humanMarks.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.agentTurns.clear();
    this.activeTurnByImage.clear();
    const valueFor = (values, key, id) => {
      if (values && Object.hasOwn(values, key)) return values[key];
      if (values && Object.hasOwn(values, id)) return values[id];
      return undefined;
    };
    for (const [image, key] of companionImageKeys(images)) {
      const ref = this.imageRefOf(image);
      this.allocator.observeExisting(ref, valueFor(snapshot.allocatorCounters, key, image.id));
      const marks = valueFor(snapshot.humanMarksByImage, key, image.id);
      if (Array.isArray(marks)) {
        this.humanMarks.set(image.id, marks.filter(mark => Number.isSafeInteger(mark?.number) && mark.number > 0).map(mark => {
          this.allocator.observeExisting(ref, mark.number);
          return {...structuredClone(mark), imageId: image.id, uri: canonicalUri('roi', {
            assetId: ref.assetId, imageRev: ref.revision, frame: ref.frame,
            markId: `m${mark.number}`, markRev: mark.revision,
          })};
        }));
      }
      const turns = valueFor(snapshot.agentTurnsByImage, key, image.id);
      const activeTurn = valueFor(snapshot.activeTurnByImage, key, image.id);
      if (Array.isArray(turns)) {
        const validTurns = turns.filter(turn => typeof turn?.turnId === 'string' && Array.isArray(turn.shapes));
        this.agentTurns.set(image.id, structuredClone(validTurns));
        if (validTurns.some(turn => turn.turnId === activeTurn)) this.activeTurnByImage.set(image.id, activeTurn);
      }
    }
    if (this.humanMarks.size) this.layerVisibility.L1 = true;
    if (this.agentTurns.size) this.layerVisibility.L2 = true;
    const activeId = this.activeImage()?.id;
    const markedImages = images.filter(img => this.getHumanMarks(img.id).length > 0);
    this.lastAnnotatedImageId = (activeId && this.getHumanMarks(activeId).length)
      ? activeId
      : (markedImages.at(-1)?.id || null);
    this.inspectionCleanView = false;
    this.codexSince = snapshot.codexSince || 0;
    this.setCodexSessionId(snapshot.codexSessionId);
    this.emitChange('marks-changed');
    this.emitChange('step-changed', {nodeId: this.activeStepNodeId});
    this.emitChange('image-selected', {imageId: this.activeImage()?.id || null});
    this.emitChange('presentation-applied');
  }

  getRecentProjects() {
    const entries = Object.entries(this.companionState?.projects || {})
      .filter(([path, snap]) => typeof path === 'string' && path.trim() && snap && typeof snap === 'object')
      .sort(([, a], [, b]) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0));
    const seen = new Set();
    const list = [];
    const push = (path, savedAt = 0) => {
      if (!path || seen.has(path)) return;
      seen.add(path);
      const trimmed = path.replace(/[\\/]+$/, '');
      const parts = trimmed.split(/[\\/]/);
      const base = parts.pop() || trimmed;
      const parent = parts.at(-1) || '';
      const inManagedWorkspace = /[\\/]studio\.agentcv\.desktop[\\/]workspaces[\\/]/i.test(trimmed);
      const name = base.replace(/\.agentcv$/i, '') || base;
      list.push({
        path,
        name,
        folder: inManagedWorkspace ? '工作区' : parent,
        savedAt: Number(savedAt) || 0,
        current: path === this.projectPath,
      });
    };
    if (this.projectPath && !entries.some(([p]) => p === this.projectPath)) {
      push(this.projectPath, Date.now());
    }
    for (const [path, snap] of entries) push(path, snap.savedAt);
    if (this.companionState?.lastProjectPath) push(this.companionState.lastProjectPath, 0);
    return list;
  }

  setPreferredCliProfile(profile) {
    if (!['codex', 'agy', 'claude', 'shell'].includes(profile)) return;
    if (this.companionState.lastCliProfile === profile) return;
    this.companionState = {...this.companionState, lastCliProfile: profile};
    this.saveCompanionState({immediate: true, allowWithoutProject: true}).catch(err => this._reportCompanionSaveError(err));
  }

  async loadCompanionState() {
    if (!isTauri()) return;
    try {
      const raw = await invoke('v2_read_companion_state');
      const state = raw ? JSON.parse(raw) : null;
      if (state?.schema !== COMPANION_SCHEMA) return;
      const lastCliProfile = ['codex', 'agy', 'claude', 'shell'].includes(state.lastCliProfile) ? state.lastCliProfile : null;
      this.companionState = {
        schema: COMPANION_SCHEMA,
        lastProjectPath: typeof state.lastProjectPath === 'string' ? state.lastProjectPath : null,
        lastCliProfile,
        projects: recentCompanionProjects(state.projects),
      };
      this.emitChange('companion-state-loaded', {lastCliProfile});
    } catch (err) {
      this.emitChange('toast', {level: 'warn', text: `无法读取 AgentCV v2 恢复资料：${err?.message || err}`});
    }
  }

  _reportCompanionSaveError(err) {
    this.emitChange('toast', {level: 'warn', text: `无法保存 AgentCV v2 恢复资料：${err?.message || err}`});
  }

  async saveCompanionState({immediate = false, allowWithoutProject = false} = {}) {
    if (!isTauri()) return;
    clearTimeout(this.companionSaveTimer);
    this.companionSaveTimer = null;
    if (!this.projectPath && !allowWithoutProject) return this.companionWrite;
    if (!immediate) {
      this.companionSaveTimer = setTimeout(() => {
        this.saveCompanionState({immediate: true, allowWithoutProject}).catch(err => this._reportCompanionSaveError(err));
      }, 400);
      return;
    }
    const path = this.projectPath;
    const projects = {...this.companionState.projects};
    if (path) delete projects[path];
    const state = {
      schema: COMPANION_SCHEMA,
      lastProjectPath: path || this.companionState.lastProjectPath || null,
      lastCliProfile: this.companionState.lastCliProfile || null,
      projects: path
        ? {[path]: this.exportProjectSessionState(), ...recentCompanionProjects(projects, 19)}
        : recentCompanionProjects(projects, 20),
    };
    const encoder = new TextEncoder();
    let content = JSON.stringify(state);
    for (const olderPath of Object.keys(state.projects).reverse()) {
      if (encoder.encode(content).length <= MAX_COMPANION_BYTES) break;
      if (olderPath === path) throw new Error('当前项目的恢复资料超过 8 MiB');
      delete state.projects[olderPath];
      content = JSON.stringify(state);
    }
    this.companionState = state;
    const write = this.companionWrite.then(() => invoke('v2_write_companion_state', {content}));
    this.companionWrite = write.catch(() => {});
    return write;
  }

  async initBridge() {
    if (!isTauri()) {
      this.cliInfo = {codex: null, agy: null, claude: null, ghosttyApp: false, shell: '/bin/zsh'};
      return null;
    }
    try {
      this.cliInfo = await invoke('ghostty_detect_clis');
      this.bridgeInfo = await invoke('session_bridge_start');
      await listen('agentcv-bridge-request', async event => {
        const {requestId} = event.payload || {};
        if (!requestId) return;
        let reply;
        try {
          reply = await this.dispatchBridgeRequest(event.payload);
        } catch (err) {
          reply = {error: err?.message || String(err)};
        }
        await invoke('session_bridge_respond', {requestId, result: reply}).catch(() => {});
      });
      this.emitChange('bridge-ready', this.bridgeInfo);
      return this.bridgeInfo;
    } catch (err) {
      this.emitChange('toast', {level: 'warn', text: `Session Bridge 未就绪：${err?.message || err}`});
      return null;
    }
  }

  async dispatchBridgeRequest({scope, channel, payload}) {
    if (scope !== this.bridgeScope) throw Error('此终端所属的项目会话已经切换。');
    if (channel === 'mcp') {
      const result = await this._handleMcpRequest(payload);
      if (scope !== this.bridgeScope) throw Error('项目已切换，此请求已结束。');
      return result;
    }
    return this.executeSlashCommand(payload?.raw || payload?.command || 'status');
  }

  async agentDirectory(id) {
    if (!isTauri()) return null;
    return invoke('project_agent_workspace', {workspaceId: id});
  }

  async ensureAgentDirectory() {
    const project = this.project;
    const cwd = this.agentCwd || await this.agentDirectory(project.data.agentWorkspaceId);
    if (this.project === project) this.agentCwd = cwd;
    return cwd;
  }

  activeImage() {
    const imgs = this.project.data?.images || [];
    if (!imgs.length) return null;
    return imgs.find(i => i.id === this.project.data.activeId) || imgs[0];
  }

  imageRefOf(img) {
    if (!img) return null;
    return {
      assetId: img.id,
      revision: img.sha256 || img.id,
      frame: Number(img.frame ?? 0),
      cameraId: img.cameraId || 'default',
      width: Number(img.width) || 0,
      height: Number(img.height) || 0,
      name: img.name || img.id,
    };
  }

  findImage(query) {
    const imgs = this.project.data?.images || [];
    if (!query) return this.activeImage();
    const q = String(query).trim();
    return (
      imgs.find(i => i.id === q) ||
      imgs.find(i => i.name === q) ||
      imgs.find(i => (i.name || '').replace(/\.[^.]+$/, '') === q.replace(/\.[^.]+$/, '')) ||
      imgs.find(i => (i.name || '').toLowerCase().includes(q.toLowerCase())) ||
      null
    );
  }

  async loadImageBitmap(img) {
    if (!img) return null;
    const project = this.project;
    const key = `${project.epoch}:${img.id}`;
    if (this.decodedCache.has(key)) return this.decodedCache.get(key);
    let dataURL = img.dataURL || img.dataUrl;
    if (!dataURL && typeof this.project.readImageAsset === 'function') {
      dataURL = await this.project.readImageAsset(img.id);
    }
    if (!dataURL) return null;
    const decoded = await decode(dataURL);
    const entry = {dataURL, bitmap: decoded.image || decoded.bitmap || decoded, width: decoded.width || img.width, height: decoded.height || img.height};
    if (project !== this.project) throw Error('项目已切换');
    this.decodedCache.set(key, entry);
    return entry;
  }

  selectImage(imageId, {fromUser = true} = {}) {
    const img = this.findImage(imageId);
    if (!img) return null;
    this.clearExternalPreview();
    if (this.project.data.activeId !== img.id) {
      this.project.data.activeId = img.id;
      this.activeStepArtifactId = null;
      if (fromUser) {
        this.navEpoch++;
        if (this.layout.mode === 'SPLIT' || this.layout.mode === 'CURTAIN' || this.layout.mode === 'BLEND') {
          this.layout = {mode: 'IN_PLACE', divider: 0.5, opacity: 0.45, rightImageId: null, raster: null, contactIds: this.layout.contactIds};
        }
        this.accessory = {kind: 'NONE'};
      }
      this.emitChange('image-selected', {imageId: img.id});
    }
    return img;
  }

  stepImage(delta) {
    const imgs = this.project.data?.images || [];
    if (!imgs.length) return null;
    const idx = Math.max(0, imgs.findIndex(i => i.id === this.project.data.activeId));
    const next = imgs[(idx + delta + imgs.length) % imgs.length];
    return this.selectImage(next.id, {fromUser: true});
  }

  setInspectionCleanView(enabled) {
    const next = Boolean(enabled);
    if (this.inspectionCleanView === next) return false;
    this.inspectionCleanView = next;
    this.emitChange('inspection-view-changed', {clean: next});
    return true;
  }

  getLastAnnotatedImage() {
    const imgs = this.project.data?.images || [];
    const hasBoardContent = id => this.getHumanMarks(id).length > 0 || (this.agentTurns.get(id) || []).length > 0;
    if (this.lastAnnotatedImageId && hasBoardContent(this.lastAnnotatedImageId)) {
      const hit = imgs.find(i => i.id === this.lastAnnotatedImageId);
      if (hit) return hit;
    }
    return [...imgs].reverse().find(i => this.getHumanMarks(i.id).length > 0) ||
      [...imgs].reverse().find(i => (this.agentTurns.get(i.id) || []).length > 0) || null;
  }

  returnToAnnotatedImage() {
    const img = this.getLastAnnotatedImage();
    if (!img) return null;
    this.inspectionCleanView = false;
    this.batchRunSummary = null;
    if (this.activeImage()?.id !== img.id) {
      this.selectImage(img.id, {fromUser: true});
    } else {
      this.clearExternalPreview();
      this.emitChange('inspection-view-changed', {clean: false});
    }
    return img;
  }

  getEligibleInspectionImages() {
    const imgs = this.project.data?.images || [];
    const refs = new Set(Object.values(this.project.purposeScheme?.execution?.referenceInputs || {}));
    const eligible = refs.size ? imgs.filter(i => !refs.has(i.id)) : imgs;
    return eligible.length ? eligible : imgs;
  }

  nextInspectionImage(delta = 1) {
    const list = this.getEligibleInspectionImages();
    if (!list.length) return null;
    const activeId = this.activeImage()?.id;
    const idx = list.findIndex(i => i.id === activeId);
    const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
    return list[nextIdx];
  }

  async runNextImage(options = {}) {
    if (this.busy) return {ok: false, text: '当前已有检测任务正在运行'};
    const next = this.nextInspectionImage(1);
    if (!next) return {ok: false, text: '当前项目暂无可运行原图'};
    const current = this.activeImage();
    if (current && (this.getHumanMarks(current.id).length || (this.agentTurns.get(current.id) || []).length)) {
      this.lastAnnotatedImageId = current.id;
    }
    if (current?.id !== next.id) {
      this.selectImage(next.id, {fromUser: true});
    }
    return this.runInspection('current', options);
  }

  stopInspection() {
    if (!this.runAbortController) return false;
    this.runAbortController.abort();
    this.emitChange('toast', {level: 'info', text: '正在停止连续运行（当前工件完成后停下）…'});
    return true;
  }

  /**
   * L1 Human Mark CRUD (monotonic #n, human-exclusive, undoable).
   */
  getHumanMarks(imageId) {
    return this.humanMarks.get(imageId) || [];
  }

  addHumanMark(imageId, geometry, label = '') {
    const img = this.findImage(imageId);
    if (!img) return null;
    const ref = this.imageRefOf(img);
    const number = this.allocator.next(ref);
    const mark = {
      id: uid(),
      number,
      revision: '1',
      imageId: img.id,
      uri: canonicalUri('roi', {assetId: ref.assetId, imageRev: ref.revision, frame: ref.frame, markId: `m${number}`, markRev: '1'}),
      geometry,
      label,
      author: 'human',
      createdAt: new Date().toISOString(),
    };
    if (label) rememberAlias(this.project.data.markAliases ??= {}, geometry.kind, label);
    const list = [...this.getHumanMarks(img.id), mark];
    this.humanMarks.set(img.id, list);
    this.lastAnnotatedImageId = img.id;
    this.inspectionCleanView = false;
    this.undoStack.push({kind: 'add', imageId: img.id, mark});
    this.redoStack = [];
    this.intentEpoch++;
    this.project.dirty = true;
    this.emitChange('marks-changed', {imageId: img.id, mark});
    return mark;
  }

  deleteHumanMark(imageId, markId) {
    const list = this.getHumanMarks(imageId);
    const idx = list.findIndex(m => m.id === markId);
    if (idx < 0) return false;
    const [removed] = list.splice(idx, 1);
    this.humanMarks.set(imageId, [...list]);
    this.undoStack.push({kind: 'delete', imageId, mark: removed, index: idx});
    this.redoStack = [];
    this.intentEpoch++;
    this.project.dirty = true;
    this.emitChange('marks-changed', {imageId});
    return true;
  }

  moveHumanMark(imageId, markId, geometry, label) {
    const img = this.findImage(imageId);
    if (!img || !isValidGeometry(geometry)) return false;
    const list = [...this.getHumanMarks(img.id)];
    const index = list.findIndex(mark => mark.id === markId);
    const before = list[index];
    if (!before || before.geometry.kind !== geometry.kind) return false;
    const ref = this.imageRefOf(img);
    const revision = uid();
    const nextLabel = label ?? before.label;
    if (nextLabel && nextLabel !== before.label) rememberAlias(this.project.data.markAliases ??= {}, geometry.kind, nextLabel);
    const mark = {...before, label:nextLabel, geometry, revision, uri: canonicalUri('roi', {
      assetId: ref.assetId, imageRev: ref.revision, frame: ref.frame, markId: `m${before.number}`, markRev: revision,
    })};
    list[index] = mark;
    this.humanMarks.set(img.id, list);
    this.lastAnnotatedImageId = img.id;
    this.inspectionCleanView = false;
    this.undoStack.push({kind: 'move', imageId: img.id, index, before, mark});
    this.redoStack = [];
    this.intentEpoch++;
    this.project.dirty = true;
    this.emitChange('marks-changed', {imageId: img.id, mark});
    return true;
  }

  adoptAgentShapeToL1(imageId, shape) {
    if (!shape?.geometry) return null;
    return this.addHumanMark(imageId, structuredClone(shape.geometry), shape.label ? `${shape.label}（采纳）` : '采纳标注');
  }

  undo() {
    const op = this.undoStack.pop();
    if (!op) return false;
    const list = [...this.getHumanMarks(op.imageId)];
    if (op.kind === 'add') {
      this.humanMarks.set(op.imageId, list.filter(m => m.id !== op.mark.id));
    } else if (op.kind === 'delete') {
      list.splice(op.index, 0, op.mark);
      this.humanMarks.set(op.imageId, list);
    } else if (op.kind === 'move') {
      list[op.index] = op.before;
      this.humanMarks.set(op.imageId, list);
      this.intentEpoch++;
      this.project.dirty = true;
    }
    this.redoStack.push(op);
    this.emitChange('marks-changed', {imageId: op.imageId});
    return true;
  }

  redo() {
    const op = this.redoStack.pop();
    if (!op) return false;
    const list = [...this.getHumanMarks(op.imageId)];
    if (op.kind === 'add') {
      list.push(op.mark);
      this.humanMarks.set(op.imageId, list);
    } else if (op.kind === 'delete') {
      this.humanMarks.set(op.imageId, list.filter(m => m.id !== op.mark.id));
    } else if (op.kind === 'move') {
      list[op.index] = op.mark;
      this.humanMarks.set(op.imageId, list);
      this.intentEpoch++;
      this.project.dirty = true;
    }
    this.undoStack.push(op);
    this.emitChange('marks-changed', {imageId: op.imageId});
    return true;
  }

  setActiveStep(nodeId, artifactId = null, {autoLoadDiagnostics = true} = {}) {
    this.clearExternalPreview();
    this.activeStepNodeId = nodeId;
    this.activeStepArtifactId = artifactId;
    if (nodeId == null) this.stepCompareOriginal = false;
    this.emitChange('step-changed', {nodeId, artifactId});
    if (autoLoadDiagnostics && nodeId != null) {
      queueMicrotask(() => {
        this.ensureStepDiagnostics(nodeId).catch(() => {});
      });
    }
  }

  async ensureStepDiagnostics(nodeId = this.activeStepNodeId) {
    if (!isTauri() || this.busy || nodeId == null) return null;
    const img = this.activeImage();
    if (!img) return null;
    if (!this.project.purposeScheme?.operatorGraph?.nodes?.some(n => n.id === nodeId)) return null;
    const live = this.liveWorkpieceResults.get(img.id);
    if (live?.diagnostics) return null;
    return this.runInspection('current', {focusNodeId: nodeId, diagnostics: true, preserveView: true});
  }

  buildExplainNodePrompt(nodeQuery = '') {
    const nodes = this.project.purposeScheme?.operatorGraph?.nodes || [];
    const q = String(nodeQuery || '').trim().replace(/^\[node:|\]$/g, '');
    const node = (q && (
      nodes.find(n => n.id === q) ||
      nodes.find(n => (n.title || '').includes(q)) ||
      nodes.find(n => n.id.toLowerCase().includes(q.toLowerCase()))
    )) || nodes.find(n => n.id === this.activeStepNodeId) || nodes[0];
    if (!node) return null;
    const img = this.activeImage();
    const imgPart = img ? `，并结合当前图 [img:${img.name}] 的实测数值` : '';
    return {
      node,
      prompt: `请严格对照算子节点 [node:${node.id}]（${node.title || node.id}）的真实执行源码与参数${imgPart}，用数学公式、几何步骤和判定不等式解释它是如何检测的，并列出关键阈值与可能存在的边界假设风险。`,
    };
  }

  setStepArtifact(artifactId) {
    this.setActiveStep(this.activeStepNodeId, artifactId);
  }

  toggleStepCompare(force) {
    this.stepCompareOriginal = this.activeStepNodeId != null && (force ?? !this.stepCompareOriginal);
    this.emitChange('step-changed', {compareOriginal: this.stepCompareOriginal});
  }

  getSchemeSteps() {
    const scheme = this.project.purposeScheme;
    const nodes = (scheme?.operatorGraph?.nodes || []).map(node => ({...node, kind: node.kind || 'procedure'}));
    const {items} = layoutFlowchart(nodes, scheme?.operatorGraph?.edges || []);
    const numbers = new Map(items.map(({node, number}) => [node.id, number]));
    return nodes.map(node => {
      const title = purposeNodeTitle(scheme, node);
      const number = numbers.get(node.id);
      const chars = [...title.replace(/^(共用图像|动态)/u, '').replace(/主工件定位$/u, '定位').replace(/包含分析$/u, '').replace(/未焊检测$/u, '检测')];
      const short = chars.length > 12 ? chars.slice(0, 11).join('') + '…' : chars.join('');
      return {id: node.id, title, shortTitle: number ? `${number} ${short}` : short, kind: node.kind};
    });
  }

  getDatasetSummary() {
    const entries = this.project.data.datasetExecutions || [];
    const entry = entries.findLast(run => run.inspectionScope !== 'current') || entries.at(-1);
    const status = entry && !entry.counts?.regression ? projectSchemeStatus(this.project, {limit: 1}) : null;
    const legacy = !entry && this.project.data.purposeAcceptance;
    const units = entry?.units || legacy?.judgement?.images?.map(({imageId}) => legacyVerdictRecord(legacy, imageId)) || [];
    const regression = entry?.counts?.regression;
    const selectedStatus = status?.dataset?.execution?.id === entry?.id ? status?.regression : null;
    return {
      processed: entry?.processed ?? units.length,
      total: entry?.total ?? this.project.data.images?.length ?? 0,
      matched: regression?.matched ?? selectedStatus?.passed ?? units.filter(unit => regressionOf(unit) === 'MATCH').length,
      mismatched: regression?.mismatched ?? selectedStatus?.failed ?? units.filter(unit => regressionOf(unit) === 'MISMATCH').length,
      faults: entry?.counts?.execution?.FAULT ?? units.filter(unit => (unit.execution?.status || unit.execution) === 'FAULT' || unit.finalExit === 'FAULT').length,
      executionId: entry?.id ?? null,
      hasExecution: Boolean(entry || legacy),
    };
  }

  _savedImageExecution(imageId) {
    return (this.project.data.datasetExecutions || []).findLast(entry =>
      entry.units?.some(unit => unitMatchesImage(unit, imageId)));
  }

  _savedImageUnit(imageId) {
    return this._savedImageExecution(imageId)?.units.findLast(unit => unitMatchesImage(unit, imageId));
  }

  async loadArchivedStep(imageId, nodeId) {
    if (nodeId == null || !isTauri() || this.liveWorkpieceResults.has(imageId)) return;
    const project = this.project;
    const epoch = project.epoch;
    const execution = this._savedImageExecution(imageId);
    const unit = execution?.units.findLast(item => unitMatchesImage(item, imageId));
    const reference = unit?.recordRef;
    if (!reference || nodeWithNoRun(unit.nodeStates?.find(item => item.nodeId === nodeId))) return;
    if (this.archivedStep?.unit === unit && this.archivedStep.nodeId === nodeId) return;

    const records = createInspectionRecords(invoke);
    const saved = await records.read(reference);
    if (saved.executionId !== execution.id || saved.record?.unitId !== unit.unitId ||
        !unitMatchesImage(saved.record, imageId)) return;
    const run = saved.runs?.find(item => item.schemeNodeId === nodeId && unit.runIds?.includes(item.runId));
    if (run) {
      run.artifacts = await Promise.all((run.artifacts || []).map(async artifact => {
        if (artifact.type !== 'image' || artifact.pixelRetention === 'metadata-only' || artifact.dataURL || artifact.dataUrl) return artifact;
        const loaded = await records.artifact({...reference, runId: run.runId, artifactId: artifact.id}).catch(() => null);
        const dataURL = loaded?.dataURL || loaded?.dataUrl;
        return dataURL ? {...artifact, dataURL} : artifact;
      }));
    }
    if (this.project === project && project.epoch === epoch && this.activeImage()?.id === imageId &&
        this.activeStepNodeId === nodeId && this._savedImageUnit(imageId) === unit && !this.liveWorkpieceResults.has(imageId)) {
      this.archivedStep = {imageId, unit, nodeId, record: saved.record, run};
    }
  }

  getImageVerdict(imageId) {
    const record = this.liveWorkpieceResults.get(imageId)?.record || this._savedImageUnit(imageId) ||
      legacyVerdictRecord(this.project.data.purposeAcceptance, imageId);
    if (!record) return null;
    const result = categoryOf(record);
    const categoryId = result.categoryId || record.categoryId || (typeof result === 'string' ? result : null);
    const category = this.project.purposeScheme?.classificationSpec?.categories?.find(item => item.id === categoryId);
    const executionStatus = record.execution?.status || record.execution || (record.finalExit === 'FAULT' ? 'FAULT' : null);
    const categoryTitle = category?.title || category?.label || categoryId || '待判定';
    return {
      categoryId,
      categoryTitle: executionStatus === 'FAULT' ? '执行故障' : categoryTitle,
      quality: result.quality || record.quality || category?.quality || 'undetermined',
      regressionStatus: regressionOf(record) || 'UNLABELLED',
      expected: record.regression?.expected ?? record.expectedClassification ?? record.expected ?? null,
      reasons: result.reasons || record.reasons || result.faults ||
        [result.reason, record.regression?.reason || record.regressionReason].filter(Boolean),
      nodeStates: record.nodeStates || [],
      executionStatus,
    };
  }

  async inspectionResult(image, nodeId) {
    const project = this.project;
    const live = this.liveWorkpieceResults.get(image.id);
    const execution = live ? null : this._savedImageExecution(image.id);
    const unit = execution?.units.findLast(item => unitMatchesImage(item,image.id));
    const acceptance = project.data.purposeAcceptance;
    const record = live?.record || unit || legacyVerdictRecord(acceptance,image.id);
    const runIds = new Set(unit?.runIds || acceptance?.runIds || []);
    let runs = live?.runs || (project.data.algorithmRuns || []).filter(r =>
      runIds.has(r.runId) && (unit || runMatchesImage(r,image.id)));
    if (!live && unit?.recordRef && runs.length < runIds.size && (!nodeId || !runs.some(r => r.schemeNodeId === nodeId))) {
      const saved = await createInspectionRecords(invoke).read(unit.recordRef);
      if (this.project !== project || this._savedImageUnit(image.id) !== unit ||
          saved.executionId !== execution.id || saved.record?.unitId !== unit.unitId || !unitMatchesImage(saved.record,image.id)) {
        throw Error('检测记录已变更，请重新读取');
      }
      runs = (saved.runs || []).filter(r => runIds.has(r.runId));
    }
    if (!record && !runs.length) return null;
    return inspectionReport(image, record, runs, this.getImageVerdict(image.id), nodeId);
  }

  _imageRuns(imageId) {
    const live = this.liveWorkpieceResults.get(imageId)?.runs || [];
    const archived = this.archivedStep?.imageId === imageId && this.archivedStep.unit === this._savedImageUnit(imageId)
      ? this.archivedStep.run : null;
    return [
      [...live].reverse(),
      [...(archived ? [archived] : []), ...(this.project.data.algorithmRuns || []).filter(run => runMatchesImage(run, imageId)).reverse()],
    ];
  }

  runArtifactURL(imageId, run, artifact, unitId) {
    const cached = this.liveWorkpieceResults.get(imageId)?.artifactsByRun?.get(run?.runId);
    return artifact.dataURL || artifact.dataUrl || cached?.find(item => item.id === artifact.id)?.dataURL ||
      workpieceArtifactPixel(this.project, run?.workpieceUnit?.id || unitId, run?.runId, artifact.id);
  }

  getStepViewForImage(imageId, nodeId) {
    if (nodeId == null) return null;
    const live = this.liveWorkpieceResults.get(imageId);
    const saved = this._savedImageUnit(imageId);
    const active = this.busy ? activeWorkpieceExecution(this.project) : null;
    const record = (active?.imageIds?.includes(imageId) ? active : null) || live?.record ||
      (this.archivedStep?.imageId === imageId && this.archivedStep.unit === saved ? this.archivedStep.record : saved);
    const nodeState = record?.nodeStates?.find(item => item.nodeId === nodeId);
    const run = nodeWithNoRun(nodeState) ? null : this._imageRuns(imageId).flat().find(item =>
      item.schemeNodeId === nodeId && (!record?.runIds || record.runIds.includes(item.runId)));
    if (!run && !nodeState) return null;
    const artifacts = [];
    const metadataOnlyArtifactNames = [];
    for (const artifact of run?.artifacts || []) {
      if (artifact.type !== 'image') continue;
      const url = this.runArtifactURL(imageId, run, artifact, record?.unitId);
      if (typeof url === 'string' && /^(?:data:image\/|https?:\/\/|agentcv-memory:\/\/|asset:\/\/|blob:)/i.test(url)) {
        artifacts.push({...artifact, dataURL: url});
      } else {
        metadataOnlyArtifactNames.push(artifact.label || artifact.name || artifact.id);
      }
    }
    const preferredArtifact = preferredStepArtifacts.map(id => artifacts.find(item => item.id === id)).find(Boolean) || artifacts[0] || null;
    const objects = contourObjects(run);
    return {
      run, nodeState, artifacts, metadataOnlyArtifactNames, preferredArtifact,
      structuredLayersCount: run?.structuredLayers?.length || 0,
      summary: stepSummary(run, objects),
    };
  }

  getAlgorithmOverlayForImage(imageId, nodeId = null) {
    const record = this.liveWorkpieceResults.get(imageId)?.record || this._savedImageUnit(imageId);
    const unavailable = new Set(record?.nodeStates?.filter(nodeWithNoRun).map(item => item.nodeId));
    for (const source of this._imageRuns(imageId)) {
      const runs = source.filter(run => (nodeId == null || run.schemeNodeId === nodeId) && !unavailable.has(run.schemeNodeId));
      for (const run of runs) {
        const overlay = extractVectorOverlay(run) || structuredOverlay(run);
        if (overlay) return {runId: run.runId, nodeId: run.schemeNodeId, overlay, status: run.status};
      }
      const run = runs.find(item => Array.isArray(item.result?.bbox) && item.result.bbox.length === 4 && item.result.bbox.every(Number.isFinite));
      if (run) {
        const [x, y, width, height] = run.result.bbox;
        const shapes = [{type: 'rect', x, y, width, height, label: '工件定位框', color: '#34d399'}];
        return {runId: run.runId, nodeId: run.schemeNodeId, overlay: {kind: 'rect', shapes}, status: run.status};
      }
    }
    return null;
  }

  /**
   * L2 Agent Turn Overlays with deterministic turn visibility (100% active / 20% prev ghost / archived).
   */
  getVisibleAgentTurns(imageId) {
    const turns = this.agentTurns.get(imageId) || [];
    const activeTurnId = this.activeTurnByImage.get(imageId) || turns.at(-1)?.turnId || null;
    const vis = computeTurnVisibility(turns, activeTurnId, this.pinnedTurnIds);
    return turns.map((turn, idx) => ({turn, visibility: vis[idx]}));
  }

  currentViewportState() {
    const img = this.activeImage();
    return {
      projectId: this.project.data?.id || 'local',
      tabId: 'main',
      paneId: 'primary',
      base: this.imageRefOf(img),
      navEpoch: this.navEpoch,
      intentEpoch: this.intentEpoch,
      presentationSlot: this.presentationSlot,
      pinned: this.pinned,
      schemeFingerprint: this.project.purposeScheme?.compilation?.schemeFingerprint || null,
      visibleSourceRect: this.viewportMetrics.visibleSourceRect,
      cameraScale: this.viewportMetrics.cameraScale,
      paneWidth: this.viewportMetrics.paneWidth,
      paneHeight: this.viewportMetrics.paneHeight,
      seenEvents: this.seenEvents,
    };
  }

  stampOrigin() {
    this.presentationSlot++;
    const img = this.activeImage();
    return {
      projectId: this.project.data?.id || 'local',
      tabId: 'main',
      paneId: 'primary',
      base: this.imageRefOf(img),
      navEpoch: this.navEpoch,
      intentEpoch: this.intentEpoch,
      presentationSlot: this.presentationSlot,
    };
  }

  /**
   * Deliver an Agent visual event (from MCP `annotate_overlay` or explicit terminal token click)
   * through the deterministic 7-rule router.
   */
  deliverVisualBundle({eventId = uid(), trigger = 'ASYNC', bundle}) {
    const viewport = this.currentViewportState();
    const decision = decidePresentation(viewport, this.activity, {eventId, trigger, complete: true, bundle});
    this.seenEvents.set(eventId, {decision, at: Date.now()});
    if (decision.disposition === 'ERROR') return decision;
    const applied = decision.disposition === 'APPLY' || decision.disposition === 'OPEN_TAB';

    // Retain valid L2 vector outputs even when presentation is deferred.
    const baseImg = this.findImage(bundle?.base?.assetId || bundle?.base?.name);
    if (baseImg && Array.isArray(bundle?.outputs)) {
      const vectorOuts = bundle.outputs.filter(o => o.layer === LAYER_KIND.L2 || o.kind === 'vector');
      if (vectorOuts.length) {
        const list = [...(this.agentTurns.get(baseImg.id) || [])];
        const existingIdx = list.findIndex(t => t.turnId === bundle.turnId);
        const turnEntry = {
          turnId: bundle.turnId || `t${list.length + 1}`,
          summary: bundle.summary || '',
          createdAt: new Date().toISOString(),
          shapes: vectorOuts.flatMap((o, oi) =>
            (o.shapes || []).map((s, si) => ({
              id: s.id || `a${si + 1}`,
              label: s.label || `a${si + 1}`,
              geometry: s.geometry || s,
              outputId: o.id || `o${oi + 1}`,
            })),
          ),
        };
        if (existingIdx >= 0) list[existingIdx] = turnEntry;
        else list.push(turnEntry);
        this.agentTurns.set(baseImg.id, list);
        if (applied) {
          this.activeTurnByImage.set(baseImg.id, turnEntry.turnId);
          if (turnEntry.shapes.length) {
            this.layerVisibility.L2 = true;
            this.inspectionCleanView = false;
          }
        }
      }
    }

    if (decision.disposition === 'CHIP') {
      const chip = {
        id: uid(),
        turnId: bundle.turnId,
        imageId: baseImg?.id || bundle.base?.assetId,
        imageName: baseImg?.name || bundle.base?.name || '图像',
        outputCount: (bundle.outputs || []).length,
        summary: bundle.summary || '',
        bundle,
      };
      this.pendingChips = [...this.pendingChips.filter(c => c.turnId !== chip.turnId), chip].slice(-6);
      this.emitChange('chip-added', {chip, decision});
      return decision;
    }

    if (applied) {
      if (baseImg && this.project.data.activeId !== baseImg.id) {
        this.project.data.activeId = baseImg.id;
      }
      if (decision.layout === 'SPLIT') {
        const rightRef = decision.right;
        const rightImg = this.findImage(rightRef?.assetId || rightRef?.name);
        this.layout = {
          mode: 'SPLIT',
          divider: decision.divider ?? 0.5,
          syncCameras: Boolean(decision.syncCameras),
          rightImageId: rightImg?.id || null,
          raster: rightImg ? null : rightRef,
          contactIds: null,
        };
      } else if (decision.layout === 'BLEND' || decision.layout === 'CURTAIN') {
        this.layout = {
          mode: decision.layout,
          divider: decision.divider ?? 0.5,
          opacity: decision.opacity ?? 0.45,
          sampling: decision.sampling || 'nearest',
          rightImageId: null,
          raster: decision.primary,
          contactIds: null,
        };
      } else if (decision.layout === 'CONTACT') {
        this.layout = {
          ...this.layout,
          contactIds: (decision.subjects || []).map(s => s.assetId),
        };
      } else {
        this.layout = {mode: 'IN_PLACE', divider: 0.5, opacity: 0.45, rightImageId: null, raster: null, contactIds: null};
      }
      this.accessory = decision.accessory || {kind: 'NONE'};
      this.projection = 'stage';
      this.emitChange('presentation-applied', {decision, bundle});
    }
    return decision;
  }

  activateChip(chipId) {
    const chip = this.pendingChips.find(c => c.id === chipId);
    if (!chip) return null;
    this.pendingChips = this.pendingChips.filter(c => c.id !== chipId);
    return this.deliverVisualBundle({eventId: `jump-${chip.id}`, trigger: 'JUMP', bundle: chip.bundle});
  }

  exitComparison() {
    if (this.layout.mode !== 'IN_PLACE' || this.layout.contactIds) {
      this.layout = {mode: 'IN_PLACE', divider: 0.5, opacity: 0.45, rightImageId: null, raster: null, contactIds: null};
      this.accessory = {kind: 'NONE'};
      this.emitChange('presentation-applied', {decision: {layout: 'IN_PLACE'}});
      return true;
    }
    return false;
  }

  /**
   * Ontology Management-by-Exception status calculator:
   * Settled items contribute 0 pixels; only Conflict / Unsettled / Unverified appear in the 28px hairline bar.
   */
  ontologyExceptions() {
    const state = understandingState(this.project || {});
    const entries = understandingEntries(state.current?.content);
    const audit = auditSchemeUnderstanding(this.project || {}, this.project.purposeScheme || {});
    let conflict = 0, unsettled = 0, unverified = 0;
    for (const e of entries) {
      if (e.state === 'conflict') conflict++;
      else if (e.state === 'unresolved' || (e.kind === 'questions' && e.state !== 'known' && e.state !== 'refuted')) unsettled++;
      else if (e.state === 'unverified') unverified++;
    }
    if (state.pending) unsettled++;
    if (audit?.status === 'DRIFTED' || audit?.status === 'NEEDS_REVIEW') conflict++;
    else if (audit?.status === 'UNBOUND' && this.project.purposeScheme?.operatorGraph?.nodes?.length) unverified++;
    return {
      conflict,
      unsettled,
      unverified,
      total: conflict + unsettled + unverified,
      missing: !state.current && !state.pending,
      hasPending: Boolean(state.pending),
      revision: state.revision || 0,
      auditStatus: audit?.status || 'NONE',
      entries,
    };
  }

  /**
   * Unified actionable queue backing the top-right exception badge (冲突 / 待决 / 草案).
   * Every item returned here maps to a concrete 1-click resolution action with zero hops.
   */
  getActionableIssues() {
    const uState = understandingState(this.project || {});
    const entries = understandingEntries(uState.current?.content);
    const audit = auditSchemeUnderstanding(this.project || {}, this.project.purposeScheme || {});
    const comp = this.getSchemeCompilation({force: true});

    const conflicts = [];
    if (audit?.status === 'DRIFTED' || audit?.status === 'NEEDS_REVIEW') {
      const errList = audit.errors || [];
      conflicts.push({
        id: 'scheme-understanding-sync',
        kind: 'scheme-sync',
        title: comp.canQuickRebind ? '方案与最新本体未同步' : '方案与本体存在语义冲突',
        summary: errList.map(e => e.message || e.code).filter(Boolean).slice(0, 2).join('；') || '检测含义已改变；旧方案需重新核对及回归',
        canQuickRebind: comp.canQuickRebind,
        errors: errList,
      });
    }
    for (const e of entries) {
      if (e.state === 'conflict') {
        conflicts.push({
          id: e.id,
          kind: 'entry-conflict',
          entry: e,
          title: e.name || e.id,
          summary: e.description || '存在冲突的定义项',
        });
      }
    }

    const unsettled = entries
      .filter(e => e.state === 'unresolved' || (e.kind === 'questions' && e.state !== 'known' && e.state !== 'refuted'))
      .map(e => ({
        id: e.id,
        kind: e.kind,
        state: e.state,
        title: e.name || e.id,
        summary: e.description || '',
        entry: e,
      }));

    const unverified = entries
      .filter(e => e.state === 'unverified')
      .map(e => ({
        id: e.id,
        kind: e.kind,
        state: e.state,
        title: e.name || e.id,
        summary: e.description || '',
        entry: e,
      }));
    if (audit?.status === 'UNBOUND' && this.project.purposeScheme?.operatorGraph?.nodes?.length) {
      unverified.unshift({
        id: 'scheme-unbound',
        kind: 'scheme-unbound',
        title: '方案尚未绑定到当前本体',
        summary: '绑定后可进行完整语义校验与版本溯源。',
        canQuickRebind: comp.canQuickRebind,
      });
    }

    const pendingDraft = uState.pending ? {
      id: uState.pending.id,
      baseRevision: uState.pending.baseRevision,
      reason: uState.pending.reason || 'Agent 提交的本体草案',
      entryCount: understandingEntries(uState.pending.content).length,
    } : null;

    return {
      missing: !uState.current && !uState.pending,
      revision: uState.revision || 0,
      pendingDraft,
      conflicts,
      unsettled,
      unverified,
      compilation: comp,
      total: (pendingDraft ? 1 : 0) + conflicts.length + unsettled.length + unverified.length,
    };
  }

  /**
   * Directly resolve an open/assumed/unresolved ontology item as a human decision.
   * Uses the canonical proposeUnderstanding -> confirmUnderstanding path and auto-rebinds
   * the scheme if it was previously clean (or cleanly rebindable), preserving full provenance.
   */
  async resolveOntologyEntry(entryId, {decision = 'known', note = '', rebindScheme = true, save = true} = {}) {
    const uState = understandingState(this.project || {});
    if (!uState.current?.content) {
      return {ok: false, text: '当前尚无已定版的项目本体，无法结项'};
    }
    if (uState.pending) {
      return {ok: false, text: '当前存在待核对草案，请先采用或驳回草案后再处理单条待决项'};
    }
    const nextContent = JSON.parse(JSON.stringify(uState.current.content));
    const kinds = ['objects', 'relations', 'quantities', 'defects', 'conditions', 'nuisanceFactors', 'questions'];
    let target = null;
    let targetKind = null;
    for (const k of kinds) {
      const list = Array.isArray(nextContent[k]) ? nextContent[k] : [];
      const found = list.find(item => item.id === entryId);
      if (found) {
        target = found;
        targetKind = k;
        break;
      }
    }
    if (!target) {
      return {ok: false, text: `未找到待处理项：${entryId}`};
    }

    const cleanNote = String(note || '').trim();
    const nextState = decision === 'refuted' ? 'refuted' : 'known';
    const srcId = `human-resolve-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const srcText = cleanNote
      ? `工程师确认「${target.name}」（${nextState === 'refuted' ? '否定/排除' : '已确认'}）：${cleanNote}`
      : `工程师按当前方案现状确认「${target.name}」（${nextState === 'refuted' ? '否定/排除' : '已确认'}）。`;
    nextContent.sources = Array.isArray(nextContent.sources) ? nextContent.sources : [];
    nextContent.sources.push({
      id: srcId,
      kind: 'human',
      ref: `studio-resolution:${target.id}`,
      text: srcText,
    });
    target.state = nextState;
    target.sourceIds = [...new Set([...(Array.isArray(target.sourceIds) ? target.sourceIds : []), srcId])];
    if (cleanNote) {
      const prefix = nextState === 'refuted' ? '【已排除】' : '【确认结论】';
      const baseDesc = String(target.description || '').trim();
      target.description = baseDesc ? `${baseDesc}\n${prefix}${cleanNote}` : `${prefix}${cleanNote}`;
    }

    const reason = cleanNote
      ? `人工确认「${target.name}」：${cleanNote.slice(0, 80)}`
      : `人工按现状确认「${target.name}」`;

    const proposal = proposeUnderstanding(this.project, nextContent, {
      expectedRevision: uState.revision,
      reason,
      actor: 'human',
    });
    const revision = confirmUnderstanding(this.project, proposal.id);
    this._schemeCompilationCache = null;

    let rebound = false;
    if (rebindScheme && this.project.purposeScheme?.operatorGraph?.nodes?.length) {
      const compAfter = this.getSchemeCompilation({force: true});
      if (!compAfter.ok && compAfter.canQuickRebind) {
        const res = await this.quickRecompileScheme({save: false});
        rebound = Boolean(res.ok && res.rebound);
      }
    }

    this.emitChange('ontology-changed', {revision: revision.revision, action: 'resolved', entryId, kind: targetKind});
    this.emitChange('project-updated', {reason: 'ontology-resolved', entryId});
    if (save) void this._autoPersistOntology();
    return {
      ok: true,
      revision: revision.revision,
      rebound,
      text: `已确认「${target.name}」${rebound ? '并自动重编方案' : ''}`,
    };
  }

  /**
   * Cached scheme compilation status for header/flowchart/HMI visibility and quick-compile.
   * Safe and side-effect free; invalidates automatically when scheme, understanding, or images change.
   */
  getSchemeCompilation({force = false} = {}) {
    const project = this.project;
    const scheme = project?.purposeScheme;
    const hasScheme = Boolean(scheme?.operatorGraph?.nodes?.length);
    if (!hasScheme) {
      return {
        hasScheme: false,
        ok: true,
        errors: [],
        warnings: [],
        questions: [],
        canQuickRebind: false,
        summary: '',
        audit: null,
      };
    }
    const uState = understandingState(project || {});
    const cacheKey = [
      project.epoch,
      schemeFingerprint(scheme),
      uState.revision || 0,
      uState.current?.at || '',
      (project.data?.images || []).length,
      (project.data?.sampleCategories || []).length,
      (project.data?.resources || []).length,
    ].join('|');
    if (!force && this._schemeCompilationCache?.key === cacheKey) {
      return this._schemeCompilationCache.value;
    }

    const audit = validateProjectScheme(project, scheme, {mode: 'scheme', sampleEvaluation: true});
    const errors = audit.errors || [];
    const warnings = audit.warnings || [];
    const questions = audit.questions || [];

    // Check whether one-click rebinding to the latest confirmed understanding resolves ALL errors cleanly.
    const rebindableCodes = new Set([
      'UNDERSTANDING_STALE',
      'UNDERSTANDING_REFERENCE_INVALID',
      'UNDERSTANDING_NOT_BOUND',
    ]);
    let canQuickRebind = false;
    if (!audit.ok && uState.current && errors.length > 0 && errors.every(e => rebindableCodes.has(e.code))) {
      try {
        const candidate = bindSchemeUnderstanding(project, scheme);
        const testAudit = validateProjectScheme(project, candidate, {mode: 'scheme', sampleEvaluation: true});
        canQuickRebind = Boolean(testAudit.ok);
      } catch {
        canQuickRebind = false;
      }
    }

    const summary = errors.map(e => e.message || e.code).filter(Boolean).slice(0, 2).join('；');
    const value = {
      hasScheme: true,
      ok: Boolean(audit.ok),
      errors,
      warnings,
      questions,
      canQuickRebind,
      summary,
      audit,
    };
    this._schemeCompilationCache = {key: cacheKey, value};
    return value;
  }

  buildCompileFixPrompt(errors = null) {
    const list = Array.isArray(errors) && errors.length ? errors : (this.getSchemeCompilation({force: true}).errors || []);
    if (!list.length) return '';
    const lines = list.slice(0, 8).map((e, i) => {
      const parts = [`${i + 1}. [${e.code || 'COMPILE_ERROR'}]${e.path ? ` (${e.path})` : ''} ${e.message || ''}`];
      if (e.hint) parts.push(`   建议：${e.hint}`);
      return parts.join('\n');
    });
    return `当前检测方案编译未通过（共 ${list.length} 项错误），请按以下诊断逐项核对修复，再调用 validate_purpose_scheme 与 set_purpose_scheme 完成编译：\n${lines.join('\n')}`;
  }

  /**
   * Quick-compile helper: if the scheme is only stale against a newly confirmed understanding
   * and passes full strict validation after rebinding, rebind & save in one click.
   * Never silently bypasses real structural, semantic, or resource errors.
   */
  async quickRecompileScheme({save = true} = {}) {
    this._schemeCompilationCache = null;
    const status = this.getSchemeCompilation({force: true});
    if (!status.hasScheme) {
      return {ok: false, hasScheme: false, canQuickRebind: false, errors: [], text: '当前项目尚无已建立的方案节点，请在终端让 Agent 建立方案'};
    }
    if (status.ok) {
      this.emitChange('scheme-compiled', {ok: true, rebound: false});
      return {ok: true, alreadyCompiled: true, rebound: false, errors: [], text: '当前方案已编译通过'};
    }
    if (status.canQuickRebind) {
      try {
        const rebound = bindSchemeUnderstanding(this.project, this.project.purposeScheme);
        const verify = validateProjectScheme(this.project, rebound, {mode: 'scheme', sampleEvaluation: true});
        if (verify.ok) {
          this.project.checkpoint?.();
          this.project.data.purposeScheme = rebound;
          this.project.dirty = true;
          this.project.event?.('purpose_scheme_rebound', {
            revision: rebound.understanding?.revision || null,
            fingerprint: rebound.understanding?.fingerprint || null,
          });
          this._schemeCompilationCache = null;
          this.emitChange('scheme-compiled', {ok: true, rebound: true});
          this.emitChange('project-updated', {reason: 'scheme-rebound'});
          if (save && isTauri() && this.projectPath) {
            try { await this.saveProject(); } catch { /* keep in-memory compile success */ }
          }
          return {
            ok: true,
            rebound: true,
            errors: [],
            text: `已重新绑定最新本体 (v${rebound.understanding?.revision || '?'}) 并编译通过`,
          };
        }
      } catch (err) {
        return {
          ok: false,
          canQuickRebind: false,
          errors: status.errors,
          prompt: this.buildCompileFixPrompt(status.errors),
          text: `快速编译失败：${err?.message || err}`,
        };
      }
    }
    return {
      ok: false,
      canQuickRebind: false,
      errors: status.errors,
      prompt: this.buildCompileFixPrompt(status.errors),
      text: `方案存在 ${status.errors.length} 项需修复的编译错误：${status.summary || '请查看详情'}`,
    };
  }

  async buildFactoryBundle() {
    const imgs = this.project?.data?.images || [];
    const urls = new Map();
    for (const img of imgs) {
      let url = img?.dataURL || img?.dataUrl || null;
      if (!url && img && typeof this.project?.readImageAsset === 'function') {
        try { url = await this.project.readImageAsset(img.id); } catch { /* ignore */ }
      }
      if (url) urls.set(img.id, url);
    }
    return compileFactoryBundle(this.project, {
      projectPath: this.projectPath || null,
      imageResolver: img => urls.get(img?.id) || img?.dataURL || img?.dataUrl || null,
    });
  }

  /**
   * Non-destructively execute the real operator pipeline on a single image with
   * temporary `paramOverrides` for Factory HMI Setup WYSIWYG live preview.
   * Never mutates `this.project.data`, `purposeScheme`, or `algorithmRuns`.
   */
  async previewFactoryParams({sampleId, paramOverrides = {}, signal = null} = {}) {
    if (!isTauri()) {
      return {ok: false, mode: 'static', reason: '浏览器预览态无本地算法后端'};
    }
    const project = this.project;
    const epoch = project?.epoch;
    const baseScheme = project?.purposeScheme;
    if (!baseScheme?.operatorGraph?.nodes?.length) {
      return {ok: false, mode: 'static', reason: '当前项目无已编译算子图'};
    }
    const imgs = project.data?.images || [];
    const img = imgs.find(i => i.id === sampleId) || this.activeImage() || imgs[0];
    if (!img) {
      return {ok: false, mode: 'static', reason: '找不到对应原图'};
    }

    const started = performance.now();
    const previewScheme = applyParamOverridesToScheme(baseScheme, paramOverrides);
    const previewProject = Object.create(project);
    previewProject.data = {
      ...project.data,
      purposeScheme: previewScheme,
      algorithmRuns: [],
      datasetExecutions: [],
    };

    const compilation = validateProjectScheme(previewProject, previewScheme, {mode: 'scheme', sampleEvaluation: true});
    if (!compilation.ok) {
      const status = this.getSchemeCompilation({force: true});
      const summary = (compilation.errors || []).map(e => e.message || e.code).filter(Boolean).slice(0, 2).join('；');
      return {
        ok: false,
        mode: 'compile-error',
        code: 'SCHEME_COMPILE_FAILED',
        canQuickRebind: status.canQuickRebind,
        errors: compilation.errors || [],
        reason: summary ? `方案未编译：${summary}` : '方案未编译：临时参数方案校验未通过',
      };
    }

    await installProjectResources(project, invoke);
    if (signal?.aborted || this.project !== project || project.epoch !== epoch) {
      return {ok: false, aborted: true};
    }

    const referenceInputs = previewScheme.execution?.referenceInputs || {};
    const referenceIds = [...new Set(Object.values(referenceInputs))];
    const inputIds = [...new Set([img.id, ...referenceIds])];
    if (project.ensureImagePixels) {
      for (const id of inputIds) await project.ensureImagePixels(id);
    }
    if (signal?.aborted || this.project !== project || project.epoch !== epoch) {
      return {ok: false, aborted: true};
    }

    const byNode = new Map(previewScheme.operatorGraph.nodes.map(n => [n.id, n]));
    const orderedNodes = compilation.order.map(id => byNode.get(id)).filter(Boolean);
    const basis = schemeFingerprint(previewScheme);
    const unit = {id: img.id, imageIds: [img.id]};
    const cloneObj = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    const argsForNode = (node, upstream = {}) => {
      const context = algorithmExecutionContext(previewProject, {imageIds: inputIds});
      return {
        mode: 'scheme',
        scheme_node_id: node.id,
        title: node.title || node.id,
        code: node.code,
        ...(node.language ? {language: node.language} : {}),
        parameters_json: JSON.stringify(node.parameters || {}),
        source: context.source,
        image_ids: inputIds,
        referenceInputs,
        upstream,
        documentation: node.documentation,
        justification: {
          ...cloneObj(node.justification),
          meta: {...cloneObj(node.justification?.meta), sourceFingerprint: context.sourceFingerprint},
        },
        expected_outputs: node.expected_outputs,
        fileBackedInputs: true,
        procedureValueCapture: 'essential',
        artifactMode: 'inline',
        workpieceUnit: {id: unit.id, imageIds: [img.id], views: null},
      };
    };

    const releaseSession = beginCompiledSession(previewProject, compilation);
    let runs = [];
    let nodeStates = [];
    let decision = null;
    try {
      if (isWorkpiecePlan(previewScheme)) {
        const executeSession = createNativeSessionExecutor({
          invoke,
          Channel,
          project: previewProject,
          deferProcedureTrace: true,
        });
        const native = await runNativeWorkpieceSession(previewProject, {
          nodes: orderedNodes,
          scheme: previewScheme,
          unit,
          executionId: `factory-preview-${Date.now()}`,
          fingerprint: basis,
          argsForNode,
          executeSession,
          signal,
          isCurrent: () => !signal?.aborted && this.project === project && project.epoch === epoch,
        });
        runs = native.runs || [];
        nodeStates = native.nodeStates || [];
        decision = native.decision || null;
      } else {
        const execute = async request => {
          if (request.nativePipeline) {
            const {image: [nativeImg], plan} = request.nativePipeline;
            const response = await invoke('execute_native_pipeline', {
              request: {
                image: nativeImg,
                plan,
                planFingerprint: request.runtimePlan?.fingerprint || 'native-plan',
                pixelFingerprint: nativeImg.sourceSha256,
                inputIdentity: request.sourceBinding?.images?.[0] || {imageId: nativeImg.id},
              },
            });
            return adaptNativePipelineResponse(response, request);
          }
          return invoke('execute_cv_algorithm', {request});
        };
        const runMap = new Map();
        await scheduleWorkpieceNodes({
          nodes: orderedNodes,
          graph: previewScheme.operatorGraph,
          nodeStates,
          runMap,
          runs,
          cancelled: () => Boolean(signal?.aborted),
          recordNodeState: s => nodeStates.push(s),
          execute: async (node, upstream) => runAlgorithm(previewProject, argsForNode(node, upstream), req => execute(req)),
        });
      }
    } finally {
      releaseSession();
    }

    if (signal?.aborted || this.project !== project || project.epoch !== epoch) {
      return {ok: false, aborted: true};
    }

    const previewBundle = compileFactoryBundle({
      data: {
        ...project.data,
        purposeScheme: previewScheme,
        images: [img],
        algorithmRuns: runs,
        datasetExecutions: [{
          id: 'factory-preview',
          units: [{
            unitId: unit.id,
            imageIds: [img.id],
            runIds: runs.map(r => r.runId),
            result: decision?.result || null,
            nodeStates,
          }],
        }],
      },
    }, {
      projectPath: this.projectPath || null,
      imageResolver: () => null,
    });
    const fresh = previewBundle.goldenSamples?.[0];
    if (!fresh) {
      return {ok: false, mode: 'error', reason: '实时重算未返回样本结果'};
    }
    const elapsedMs = Math.round(performance.now() - started);
    return {
      ok: true,
      mode: 'live',
      elapsedMs,
      samplePatch: {
        overlays: fresh.overlays,
        valuesByCheck: fresh.valuesByCheck,
        workpieces: fresh.workpieces,
        stepEvidence: fresh.stepEvidence,
        ...(fresh.nodePreviewImages ? {nodePreviewImages: fresh.nodePreviewImages} : {}),
        cycleMs: elapsedMs,
        recordedCategory: fresh.recordedCategory,
        liveParamKey: computeParamOverridesKey(paramOverrides),
      },
    };
  }

  _autoPersistOntology() {
    if (!isTauri() || !this.projectPath) return Promise.resolve(null);
    return this.saveProject().catch(err => {
      this.emitChange('toast', {level: 'warn', text: `本体自动保存失败：${err?.message || err}`});
      return null;
    });
  }

  confirmOntologyProposal(proposalId) {
    const revision = confirmUnderstanding(this.project, proposalId);
    this.emitChange('ontology-changed', {revision: revision.revision, action: 'confirmed'});
    this.emitChange('toast', {level: 'info', text: `已确认项目本体 rev.${revision.revision}${this.projectPath ? '（已自动保存）' : ''}`});
    void this._autoPersistOntology();
    return revision;
  }

  rejectOntologyProposal(proposalId, reason = '暂不采用，请在终端重新对齐') {
    rejectUnderstanding(this.project, proposalId, reason);
    this.emitChange('ontology-changed', {action: 'rejected'});
    this.emitChange('toast', {level: 'info', text: '已驳回本体草案'});
    void this._autoPersistOntology();
  }

  /**
   * Project lifecycle operations (invoked via /commands or ⌘K, ZERO top-bar CRUD buttons).
   */
  async openProjectByPath(path, {restore = null} = {}) {
    if (!isTauri()) throw new Error('浏览器预览模式不支持读取本地绝对路径，请拖入 .agentcv 文件夹或 JSON 文件');
    const project = this.project;
    const epoch = project.epoch;
    const opening = ++this.projectLoadSequence;
    const loaded = await invoke('open_project_document', {path});
    if (opening !== this.projectLoadSequence) throw Error('项目载入已被较新的操作取代');
    if (restore && (this.project !== project || project.epoch !== epoch || this.projectPath !== path)) {
      throw new Error('项目已切换，无法重新载入');
    }
    return this._applyLoadedProject(loaded, loaded?.documentPath || path, restore);
  }

  async openProjectDialog() {
    if (!isTauri()) {
      this.emitChange('request-browser-file-open');
      return {text: '已弹出浏览器文件选择器'};
    }
    const opening = ++this.projectLoadSequence;
    const loaded = await invoke('open_project', {directory: this.projectPath ? this.projectPath.replace(/\/[^/]+$/, '') : null});
    if (!loaded) return {text: '已取消打开项目'};
    if (opening !== this.projectLoadSequence) throw Error('项目载入已被较新的操作取代');
    return this._applyLoadedProject(loaded, loaded.documentPath || loaded.directory || null);
  }

  async _applyLoadedProject(loaded, pathHint = null, restore = null) {
    let data = loaded?.project || loaded?.data || loaded;
    if (typeof loaded?.content === 'string') {
      data = JSON.parse(loaded.content);
    }
    if (!data || typeof data !== 'object') throw new Error('无效的 .agentcv 项目结构');
    const path = loaded?.root || loaded?.path || pathHint;
    const sequence = ++this.projectLoadSequence;
    if (this.projectPath) await this.saveCompanionState({immediate: true}).catch(err => this._reportCompanionSaveError(err));
    if (sequence !== this.projectLoadSequence) throw new Error('项目载入已被较新的操作取代');

    const project = new Workspace();
    this._wireWorkspaceStorage(project);
    await project.load(path && !data.workspaceRoot ? {...data, workspaceRoot: path} : data, decode);
    if (path) project.setWorkspaceRoot?.(path);
    if (sequence !== this.projectLoadSequence) throw new Error('项目载入已被较新的操作取代');
    // Capture edits made while the next project's active image was decoding.
    if (this.companionSaveTimer !== null) {
      this.saveCompanionState({immediate: true}).catch(err => this._reportCompanionSaveError(err));
    }
    await this.pendingSave?.promise;
    await this.issues.flush();
    const issues = new IssueBook(this);
    if (path) await issues.load(path);
    const snapshots = this.companionState.projects;
    const savedId = data.agentWorkspaceId;
    const samePath = Boolean(path && path === this.projectPath);
    const byPath = path && Object.hasOwn(snapshots, path) ? snapshots[path] : null;
    const snapshot = restore || (savedId
      ? [byPath, ...Object.values(snapshots)].find(item => item?.workspaceId === savedId)
      : byPath);
    const id = savedId || snapshot?.workspaceId || (samePath && this.project.data.agentWorkspaceId) || await legacyWorkspaceId(path);
    project.data.agentWorkspaceId = id;
    const switched = this.project.data.agentWorkspaceId !== id;
    const cwd = (!switched && this.agentCwd) || await this.agentDirectory(id);
    if (sequence !== this.projectLoadSequence) throw new Error('项目载入已被较新的操作取代');
    this.issues = issues;
    this.project = project;
    this.projectPath = path;
    this.projectTitle = data.name || (path ? path.split(/[\\/]/).filter(Boolean).pop().replace(/\.agentcv$/, '') : '已载入项目');
    this.agentCwd = cwd;
    this.legacyAgentCwd = snapshot?.legacyAgentCwd || (!savedId ? path : null);
    if (switched) this.bridgeScope = crypto.randomUUID();
    this._resetProjectSessionState();
    if (snapshot) this.restoreProjectSessionState(snapshot);
    this.emitChange('project-loaded', {title: this.projectTitle, path: this.projectPath, imageCount: (this.project.data.images || []).length, switched});
    return {
      ok: true,
      title: this.projectTitle,
      path: this.projectPath,
      images: (this.project.data.images || []).length,
      text: `已打开项目「${this.projectTitle}」（${(this.project.data.images || []).length} 张图像）`,
    };
  }

  async reloadProject() {
    if (!this.projectPath) throw new Error('当前无已打开的项目路径');
    await this.openProjectByPath(this.projectPath, {restore: this.exportProjectSessionState()});
    const image = this.activeImage();
    return {
      ok: true,
      project: this.projectTitle,
      path: this.projectPath,
      imageCount: (this.project.data.images || []).length,
      activeImage: image ? {id: image.id, name: image.name, width: image.width, height: image.height} : null,
    };
  }

  async newProject(name = '新视觉项目') {
    const sequence = ++this.projectLoadSequence;
    if (this.projectPath) await this.saveCompanionState({immediate: true}).catch(err => this._reportCompanionSaveError(err));
    await this.pendingSave?.promise;
    await this.issues.flush();
    const id = crypto.randomUUID();
    const cwd = await this.agentDirectory(id);
    if (sequence !== this.projectLoadSequence) throw new Error('项目载入已被较新的操作取代');
    this.issues = new IssueBook(this);
    this.project = new Workspace();
    this.project.data.agentWorkspaceId = id;
    this.agentCwd = cwd;
    this.legacyAgentCwd = null;
    this.bridgeScope = crypto.randomUUID();
    this._wireWorkspaceStorage();
    this.project.data.name = name;
    this.projectPath = null;
    this.projectTitle = name;
    this._resetProjectSessionState();
    this.emitChange('project-loaded', {title: this.projectTitle, path: null, imageCount: 0, switched: true, fresh: true});
    return {ok: true, title: name, text: `已新建空白项目「${name}」。将图像直接拖入左侧视觉舞台，或在终端执行 /import。`};
  }

  _resetProjectSessionState() {
    this.runAbortController?.abort();
    this.busy = false;
    this.runScope = null;
    this.directive = null;
    this.emitChange('directive-changed', {directive:null});
    this.pendingProposals = [];
    this.seenEvents.clear();
    this.codexSince = 0;
    this.dataset.close();
    this.dataset.labelUndo=[];
    this.decodedCache.clear();
    this._resetInspection();
    this.allocator = new AnchorAllocator();
    this.humanMarks.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.agentTurns.clear();
    this.activeTurnByImage.clear();
    this.pinnedTurnIds.clear();
    this.lastAnnotatedImageId = null;
    this.pendingChips = [];
    this.layout = {mode: 'IN_PLACE', divider: 0.5, opacity: 0.45, rightImageId: null, raster: null, contactIds: null};
    this.accessory = {kind: 'NONE'};
    this.navEpoch++;
    this.codexSessionId = null;
  }

  async importLocalFiles(fileList) {
    return this.dataset.import('', fileList);
  }

  persistDatasetEdits() {
    if (!this.projectPath && this.pendingSave?.project !== this.project) return Promise.resolve();
    return this.saveProject();
  }

  saveProject(firstPath = null) {
    const project = this.project;
    if (this.pendingSave?.project === project) {
      if (firstPath && firstPath !== this.pendingSave.firstPath) throw Error('正在保存到另一位置');
      this.pendingSave.again = true;
      return this.pendingSave.promise;
    }
    const job = {project, firstPath, again:false};
    this.pendingSave = job;
    job.promise = (async () => {
      let result;
      do {
        job.again = false;
        result = await this._saveProject(firstPath);
      } while (result.ok && job.again && this.project === project);
      return result;
    })().finally(() => { if (this.pendingSave === job) this.pendingSave = null; });
    return job.promise;
  }

  async _saveProject(firstPath) {
    if (!isTauri()) {
      this.project.dirty = false;
      this.emitChange('saved');
      return {ok: true, text: '浏览器预览态已标记保存'};
    }
    const project = this.project;
    const compacted = compactProjectForSave(project.data);
    const savedPath = await invoke('save_project_document', {
      content: JSON.stringify(compacted),
      path: this.projectPath || firstPath || null,
      ...(firstPath && !this.projectPath && {createNew:true}),
    });
    if (!savedPath) return {ok: false, text: '已取消保存'};
    if (this.project === project) {
      this.projectPath = savedPath;
      this.issues.path = savedPath;
      await this.issues.flush();
      project.dirty = false;
      this.emitChange('saved', {path: savedPath});
    }
    return {ok: true, path: savedPath, text: `项目已保存至 ${savedPath}`};
  }

  _beginInspectionView({batch = false} = {}) {
    const current = this.activeImage();
    if (current && (this.getHumanMarks(current.id).length || (this.agentTurns.get(current.id) || []).length)) {
      this.lastAnnotatedImageId = current.id;
    }
    this.clearExternalPreview();
    this.exitComparison();
    this.batchRunSummary = null;
    this.layerVisibility.L3 = true;
    this.setInspectionCleanView(true);
    if (batch && this.activeStepNodeId != null) {
      this.setActiveStep(null);
    }
  }

  _followBatchUnit(progress, followNavEpoch, tracker) {
    const lastUnit = progress?.units?.at(-1);
    const unitIds = lastUnit?.imageIds || [];
    for (const imageId of unitIds) {
      this.liveWorkpieceResults.delete(imageId);
    }
    const finishedId = unitIds[0];
    if (!finishedId || this.navEpoch !== followNavEpoch || !this.findImage(finishedId)) return null;
    tracker.lastImageId = finishedId;
    const now = performance.now();
    const isFinal = (progress.total != null && progress.processed >= progress.total) || progress.status !== 'RUNNING';
    if (finishedId !== tracker.displayedId && (isFinal || now - tracker.lastPaintAt >= 75)) {
      tracker.displayedId = finishedId;
      tracker.lastPaintAt = now;
      this.project.data.activeId = finishedId;
      this.activeStepArtifactId = null;
      return finishedId;
    }
    return null;
  }

  async runInspection(scope = 'current', {focusNodeId, diagnostics, preserveView = false, imageId} = {}) {
    if (!isTauri()) return {ok: false, text: '浏览器预览模式无法执行 Python/Rust 实算，请在桌面版 AgentCV.app 中运行'};
    if (this.busy) return {ok: false, text: '当前已有检测任务正在运行'};
    const project = this.project;
    const epoch = project.epoch;
    const scheme = project.purposeScheme;
    const batch = scope === 'dataset';
    if (imageId && (batch || (!isWorkpiecePlan(scheme) && imageId !== this.activeImage()?.id))) return {ok: false, text: '当前方案未提供按工件单独执行的入口'};
    const img = batch ? null : imageId ? project.data.images.find(i => i.id === imageId) : this.activeImage();
    if (!batch && !img) return {ok: false, text: '请先选择一张图像'};
    if (!scheme?.operatorGraph?.nodes?.length) {
      return {ok: false, text: '当前项目尚无已编译方案节点，请在终端让 Agent 建立方案'};
    }
    const wantDiagnostics = !batch && (diagnostics ?? Boolean(focusNodeId || this.activeStepNodeId != null));
    const isCurrentProject = () => this.project === project && project.epoch === epoch;
    if (!preserveView) {
      this.dataset.close();
      this._beginInspectionView({batch});
    }
    const followNavEpoch = this.navEpoch;
    const batchTracker = {lastImageId: null, displayedId: null, lastPaintAt: 0};
    const controller = new AbortController();
    this.runAbortController = controller;
    const started = performance.now();
    this.busy = true;
    this.runScope = wantDiagnostics && preserveView ? 'diagnostics' : scope;
    this.emitChange('busy', {busy: true, scope: this.runScope});
    try {
      await installProjectResources(project, invoke);
      if (!isCurrentProject()) return {ok: false, text: '项目已切换'};
      const execute = async request => {
        if (request.nativePipeline) {
          const {image: [image], plan} = request.nativePipeline;
          const response = await invoke('execute_native_pipeline', {request: {
            image, plan,
            planFingerprint: request.runtimePlan?.fingerprint || 'native-plan',
            pixelFingerprint: image.sourceSha256,
            inputIdentity: request.sourceBinding?.images?.[0] || {imageId: image.id},
          }});
          return adaptNativePipelineResponse(response, request);
        }
        return invoke('execute_cv_algorithm', {request});
      };
      const executeSession = createNativeSessionExecutor({invoke, Channel, project, deferProcedureTrace: batch || !wantDiagnostics});
      let lastNodeProgressAt = 0;
      const result = isWorkpiecePlan(scheme)
        ? await runDatasetScheme(project, execute, {
          ...(!batch && {units: [{id: img.id, imageIds: [img.id]}]}),
          sampleEvaluation: true,
          snapshotSampleSources: sampleRunInventory,
          executeSession,
          signal: controller.signal,
          fileBackedInputs: true,
          artifactMode: 'inspection',
          diagnostics: wantDiagnostics,
          artifactRetention: DEFAULT_BATCH_ARTIFACT_RETENTION,
          onNodeProgress: live => {
            if (!isCurrentProject()) return;
            const now = performance.now();
            if (batch && now - lastNodeProgressAt < 65 && live?.phase !== 'unit-started') return;
            lastNodeProgressAt = now;
            this.emitChange('run-node-progress', {scope, live});
          },
          onProgress: progress => {
            if (!isCurrentProject()) return;
            let streamedImageId = null;
            if (batch) {
              this.runProgress = progress;
              if (!preserveView) streamedImageId = this._followBatchUnit(progress, followNavEpoch, batchTracker);
            } else {
              const entry = project.data.datasetExecutions.at(-1);
              if (entry?.id === progress.id) entry.inspectionScope = 'current';
            }
            this.emitChange('run-progress', {scope, ...progress, streamedImageId});
          },
        })
        : await runPurposeScheme(project, execute);
      if (!isCurrentProject()) return {ok: false, text: '项目已切换'};

      let text;
      if (batch) {
        if (batchTracker.lastImageId && this.navEpoch === followNavEpoch && this.findImage(batchTracker.lastImageId)) {
          this.project.data.activeId = batchTracker.lastImageId;
          this.activeStepArtifactId = null;
        }
        const summary = this.getDatasetSummary();
        const {processed, total, matched, mismatched, faults} = summary;
        const latestExec = (project.data.datasetExecutions || []).findLast(entry => entry.inspectionScope !== 'current');
        const issueUnit = latestExec?.units?.find(u =>
          regressionOf(u) === 'MISMATCH' || (u.execution?.status || u.execution) === 'FAULT' || u.finalExit === 'FAULT');
        const cancelled = latestExec?.status === 'CANCELLED' || controller.signal.aborted;
        this.batchRunSummary = {
          processed, total, matched, mismatched, faults, cancelled,
          firstIssueImageId: issueUnit?.imageIds?.[0] || issueUnit?.imageId || null,
        };
        const faultText = result.execution ? `故障 ${faults}`
          : `节点故障 ${result.runs.filter(run => run.execution?.status === 'FAULT' || run.status !== 'SUCCEEDED').length}`;
        text = `${cancelled ? '连续运行已中止' : '连续运行完成'}：${processed}/${total} · 相符 ${matched} · 不符 ${mismatched} · ${faultText}`;
      } else {
        const runs = result.runs.filter(run => runMatchesImage(run, img.id));
        const record = result.execution?.units.find(unit => unitMatchesImage(unit, img.id)) ||
          legacyVerdictRecord(result.acceptance, img.id);
        const unitId = record?.unitId || img.id;
        const artifactsByRun = new Map(runs.map(run => [run.runId, (run.artifacts || []).flatMap(artifact => {
          if (artifact.type !== 'image') return [];
          const dataURL = artifact.dataURL || artifact.dataUrl || workpieceArtifactPixel(project, unitId, run.runId, artifact.id);
          return dataURL ? [{...artifact, dataURL}] : [];
        })]));
        this.liveWorkpieceResults.set(img.id, {unitId, record, runs, artifactsByRun, diagnostics: wantDiagnostics});

        if (this.activeImage()?.id === img.id && focusNodeId && this.activeStepNodeId !== focusNodeId) {
          this.setActiveStep(focusNodeId, null, {autoLoadDiagnostics: false});
        }
        const verdict = this.getImageVerdict(img.id);
        const elapsed = record?.timing?.totalMs ?? performance.now() - started;
        text = wantDiagnostics
          ? `阶段诊断图已内存就绪：${verdict?.categoryTitle || '无判定'} · ${elapsed.toFixed(1)} ms`
          : `本图实算完成（原图+矢量）：${verdict?.categoryTitle || '无判定'} · ${elapsed.toFixed(1)} ms`;
      }
      this.runProgress = null;
      this.emitChange('run-completed', {scope, result, diagnostics: wantDiagnostics});
      return {ok: true, scope, text, diagnostics: wantDiagnostics};
    } catch (error) {
      if (isCurrentProject()) this.emitChange('run-completed', {scope, error});
      throw error;
    } finally {
      if (this.runAbortController === controller) {
        this.runAbortController = null;
        this.runProgress = null;
        this.runScope = null;
        this.busy = false;
        this.emitChange('busy', {busy: false, scope});
      }
    }
  }

  setProjection(view, filter = null) {
    const valid = ['stage', 'graph', 'ontology', 'matrix', 'history'];
    const next = valid.includes(view) ? view : 'stage';
    this.projection = next;
    this.projectionFilter = filter;
    this.activity.overlayOpen = next !== 'stage';
    this.emitChange('projection-changed', {projection: next, filter});
    return {ok: true, projection: next};
  }

  async openTerminalLink(uri, {external = false} = {}) {
    if (!isTauri()) return {ok: false, text: '浏览器预览不支持读取本机文件：' + uri};
    const web = /^https?:\/\//i.test(uri);
    if (!external && !web) {
      let localPath = uri;
      if (/^file:\/\//i.test(uri)) {
        const path = uri.slice(7).replace(/^localhost(?=\/)/i, '');
        if (!path.startsWith('/') || path.startsWith('//')) throw new Error('仅支持本机文件 URI');
        localPath = decodeURIComponent(path);
        if (/^\/[a-z]:\//i.test(localPath) && /^win/i.test(globalThis.navigator?.platform || '')) {
          localPath = localPath.slice(1);
        }
      }
      if (/\.(png|jpe?g|bmp|webp|gif|tiff?)$/i.test(localPath)) {
        const request = {};
        this.externalPreviewRequest = request;
        try {
          const res = await invoke('ghostty_read_preview_image', {path: localPath});
          if (this.externalPreviewRequest !== request) return {ok: false};
          this.externalPreview = res;
          if (this.projection !== 'stage') this.setProjection('stage');
          this.emitChange('external-preview-changed', {preview: res});
          return {ok: true, text: '已在画布打开对比图：' + res.name + '（按 Esc 返回）'};
        } catch (error) {
          if (this.externalPreviewRequest !== request) return {ok: false};
          throw error;
        } finally {
          if (this.externalPreviewRequest === request) this.externalPreviewRequest = null;
        }
      }
    }
    await invoke('ghostty_open_target', {target: uri});
    return {ok: true, text: '已在系统应用中打开：' + uri};
  }

  clearExternalPreview() {
    this.externalPreviewRequest = null;
    if (!this.externalPreview) return false;
    this.externalPreview = null;
    this.emitChange('external-preview-changed', {preview: null});
    return true;
  }

  /**
   * Unified CLI / Slash command dispatcher — turns AgentCV into a true CLI-driven visual companion.
   */
  async executeSlashCommand(rawInput) {
    const trimmed = String(rawInput || '').trim();
    const parts = trimmed.replace(/^\//, '').split(/\s+/).filter(Boolean);
    const cmd = (parts[0] || 'help').toLowerCase();
    const argStr = parts.slice(1).join(' ').trim();

    switch (cmd) {
      case 'import':
        return this.dataset.import(trimmed.replace(/^\/?import\b/i,'').trim());
      case 'label':
        return this.dataset.label(trimmed.replace(/^\/?label\b/i,'').trim());
      case 'new-project':
        return this.newProject(argStr || '新视觉项目');
      case 'open':
        if (argStr) return this.openProjectByPath(argStr);
        if (this.hasProjectPicker && this.getRecentProjects().length) {
          this.emitChange('open-project-picker');
          return {ok: true, text: '选择最近项目或浏览系统文件夹'};
        }
        return this.openProjectDialog();
      case 'save':
        return this.saveProject();
      case 'compile': {
        const res = await this.quickRecompileScheme();
        if (!res.ok) this.emitChange('open-compile-diagnostics', {status: this.getSchemeCompilation({force: true})});
        return res;
      }
      case 'run':
        return this.runInspection('current');
      case 'next':
        return this.runNextImage();
      case 'batch':
        return this.runInspection('dataset');
      case 'stop':
        return {ok: this.stopInspection(), text: this.runAbortController ? '已请求停止连续运行' : '当前没有运行中的任务'};
      case 'stage':
      case 'view':
        return {...this.setProjection('stage'), text: '已返回主视觉画布'};
      case 'graph':
      case 'flow': {
        const hasGraph = Boolean(this.project.purposeScheme?.operatorGraph?.nodes?.length);
        return {
          ...this.setProjection('graph'),
          text: hasGraph
            ? '已全屏展开方案流程图（按 Esc 返回画布）'
            : '当前尚未形成流程图，已打开状态说明（按 Esc 返回画布）',
        };
      }
      case 'ontology':
      case 'onto':
        return {...this.setProjection('ontology'), text: '已全屏展开项目本体规格（按 Esc 返回画布）'};
      case 'confusion':
        this.setProjection('matrix');
        this.emitChange('open-confusion');
        return {ok:true,text:'已打开混淆矩阵'};
      case 'matrix':
      case 'stats':
        return {...this.setProjection('matrix'), text: '已展开全图集实算矩阵与统计（按 Esc 返回画布）'};
      case 'history':
      case 'acceptance':
        return {...this.setProjection('history'), text: '已展开版本历史与验收状态'};
      case 'factory':
        this.emitChange('open-factory-hmi');
        return {ok: true, text: '已打开触控产线预演 (Factory HMI)'};
      case 'export-factory': {
        const bundle = await this.buildFactoryBundle();
        const error = bundle.contracts.lintIssues.find(issue => issue.code.startsWith('MEASUREMENT_') && issue.severity === 'error');
        if (error) return {ok: false, text: `配方编译拦截：${error.message}`};
        this.emitChange('export-factory-bundle', {bundle});
        return {ok: true, bundle, text: `已编译离线产线配方包 ${bundle.manifest.name} (${bundle.manifest.bundleFingerprint})`};
      }
      case 'define':
      case 'implement':
      case 'verify':
        this.directive = cmd;
        this.emitChange('directive-changed', {directive: cmd});
        return {ok: true, directive: cmd, text: `已切换工作语境：/${cmd}`};
      case 'pin':
        this.pinned = true;
        this.emitChange('pin-changed', {pinned: true});
        return {ok: true, text: '当前视口已 Pin 锁定（跳转新图将自动开新标签，异步推送不改画布）'};
      case 'unpin':
        this.pinned = false;
        this.emitChange('pin-changed', {pinned: false});
        return {ok: true, text: '已解除视口 Pin 锁定'};
      case 'focus':
        return this.handleTerminalLinkJump(argStr);
      case 'gc':
      case 'compact':
        if (isTauri() && this.projectPath) {
          const r = await invoke('compact_workspace', {path: this.projectPath});
          return {ok: true, result: r, text: `工作区压缩完成：${JSON.stringify(r)}`};
        }
        return {ok: false, text: '当前无已保存的 .agentcv 工作区路径'};
      case 'status': {
        const img = this.activeImage();
        const ex = this.ontologyExceptions();
        const marks = img ? this.getHumanMarks(img.id) : [];
        return {
          ok: true,
          project: this.projectTitle,
          path: this.projectPath,
          imageCount: (this.project.data.images || []).length,
          activeImage: img?.name || null,
          humanMarks: marks.map(m => `#${m.number}`),
          exceptions: ex.total,
          text: `${this.projectTitle} | 图像 ${(this.project.data.images || []).length} 张 | 当前 ${img?.name || '无'} | 人类标注 ${marks.length} 个 | 未决异常 ${ex.total}`,
        };
      }
      case 'explain': {
        const built = this.buildExplainNodePrompt(argStr);
        if (!built) return {ok: false, text: '当前项目尚无算子节点可供解释'};
        this.emitChange('explain-node', built);
        return {ok: true, nodeId: built.node.id, prompt: built.prompt, text: `已请求 Agent 用公式解释节点「${built.node.title || built.node.id}」`};
      }
      case 'keys': {
        this.emitChange('toggle-keybar', {show: true});
        return {
          ok: true,
          text: [
            '画布常用快捷键（按 ? 可在主界面显隐底部快捷键栏）：',
            '  [ / ]               上一张 / 下一张原图（首尾循环）',
            '  Space               运行本图（复用顶栏 ▶ 运行本图）',
            '  V / K / L / E / R / P / C   选择 / 点 / 直线 / 折线 / 框选 / 多边形 / 圆（按住 Shift 连续标注）',
            '  1 / 2 / 3 / 4       显示/隐藏 人工 / Agent / 算法 / 掩膜 图层',
            '  Q                   引用选中标注或原图到终端',
            '  F / 0 / 滚轮 / 中键或右键拖动 / V 拖空白   适屏 / 1:1 原始像素 / 缩放 / 拖曳平移',
            '  ⌘Z / ⇧⌘Z            撤销 / 重做人工标注   Backspace 删除选中标注',
            '  ⌘G / ⌘O / ⌘B / ⌘J / ⌘K  流程图 / 本体 / 图集条 / 切换焦点 / 命令板',
            '  流程图内：c 展开/收起源码 · e 让 Agent 用公式解释节点 · Enter 查看步骤图',
          ].join('\n'),
        };
      }
      case 'cv-help':
      case 'help':
      default:
        return {
          ok: true,
          text: [
            'AgentCV v2 常用命令与快捷键：',
            '  /run | /next | /batch | /stop  本图实算 / 跑下一张 / 连续运行 / 停止',
            '  /explain [节点]  让 Agent 对照源码用数学公式解释检测逻辑',
            '  /keys           显示画布快捷键速查条（画布内也可按 ? 显隐）',
            '  /graph (⌘G)     全屏流程图      /ontology (⌘O) 项目本体规格',
            '  /import [folder 或路径…] 导图       /label [类别名] 连续或单张分类',
            '  /matrix (⌘4)    样本精度矩阵    /history (⌘5)  版本与验收历史',
            '  /open [路径]    打开项目        /new-project   新建项目',
            '  /save | /gc     保存工作区 / 压缩清理    /focus <token> 聚焦图像或 ROI',
            '  画布快捷键：[ / ] 切图 · Space 运行本图 · V/K/L/E/R/P/C 工具 · 1-4 图层 · Q 引用 · F/0 缩放 · 中键/右键或 V 拖空白平移 · ? 快捷键栏',
          ].join('\n'),
        };
    }
  }

  /**
   * Resolve a terminal link token ([img:...], [roi:...], [overlay:...], [diff:a|b], [node:...], [run:...])
   * and execute a deterministic JUMP on the Vision Stage.
   */
  handleTerminalLinkJump(rawToken, {openNew = false} = {}) {
    const clean = String(rawToken || '').trim().replace(/^\[|\]$/g, '').replace(/^@/, '');
    const colon = clean.indexOf(':');
    if (colon < 0) return {ok: false, text: `无法解析视觉链接：${rawToken}`};
    const kind = clean.slice(0, colon);
    const body = clean.slice(colon + 1);
    const trigger = openNew ? 'OPEN_NEW' : 'JUMP';

    if (kind === 'node') {
      this.setProjection('graph', body);
      return {ok: true, text: `已定位算子节点 ${body}`};
    }
    if (kind === 'diff') {
      const [leftName, rightName] = body.split('|');
      const leftImg = this.findImage(leftName);
      const rightImg = this.findImage(rightName);
      if (!leftImg || !rightImg) return {ok: false, text: `未找到对比图像：${body}`};
      const sameSize = leftImg.width === rightImg.width && leftImg.height === rightImg.height;
      this.deliverVisualBundle({
        trigger,
        bundle: {
          turnId: `diff-${Date.now()}`,
          base: this.imageRefOf(leftImg),
          subjects: [this.imageRefOf(leftImg), this.imageRefOf(rightImg)],
          registration: sameSize ? {kind: 'similarity', verified: true, scale: 1} : {kind: 'none', verified: false},
          outputs: [],
        },
      });
      return {ok: true, text: `已打开双图同步对比：${leftImg.name} | ${rightImg.name}`};
    }
    if (kind === 'overlay') {
      for (const [imgId, turns] of this.agentTurns.entries()) {
        const hit = turns.find(t => t.turnId === body);
        if (hit) {
          if (this.activeImage()?.id !== imgId) this.selectImage(imgId, {fromUser: true});
          this.activeTurnByImage.set(imgId, hit.turnId);
          this.layerVisibility.L2 = true;
          this.inspectionCleanView = false;
          this.accessory = {kind: 'NONE'};
          this.projection = 'stage';
          const targetBounds = computeBounds(hit.shapes);
          this.emitChange('presentation-applied', {
            turnId: hit.turnId,
            decision: targetBounds ? {camera: 'FIT_TARGET', targetBounds} : null,
          });
          return {ok: true, text: `已切换至历史回合叠加层 ${hit.turnId}`};
        }
      }
      return {ok: false, text: `未找到回合叠加层：${body}`};
    }
    if (kind === 'img' || kind === 'roi') {
      const [namePart, anchorPart] = body.split('#');
      const img = this.findImage(namePart);
      if (!img) return {ok: false, text: `未找到图像：${namePart}`};
      let focusBounds = null;
      if (anchorPart) {
        this.inspectionCleanView = false;
        const num = Number(anchorPart);
        const hMark = Number.isInteger(num) ? this.getHumanMarks(img.id).find(m => m.number === num) : null;
        const aShape = (this.agentTurns.get(img.id) || []).flatMap(t => t.shapes).find(s => s.id === anchorPart || s.label === anchorPart);
        const g = hMark?.geometry || aShape?.geometry;
        if (g) focusBounds = computeBounds([g]);
      }
      this.deliverVisualBundle({
        trigger,
        bundle: {
          turnId: `jump-${Date.now()}`,
          base: this.imageRefOf(img),
          subjects: [this.imageRefOf(img)],
          focus: focusBounds ? {frame: this.imageRefOf(img), bounds: focusBounds} : undefined,
          outputs: [],
        },
      });
      return {ok: true, text: `已聚焦 ${img.name}${anchorPart ? `#${anchorPart}` : ''}`};
    }
    return {ok: false, text: `暂不支持的链接类型：${kind}`};
  }

  /**
   * Materialize real lossless PNG base64 crops (Clean Overview + Native ROI Crops + Pairwise Union Crop)
   * using OffscreenCanvas / HTMLCanvasElement on the active decoded pixels.
   */
  async materializeVisualRef({refs = [], image_id = null} = {}, snapshotMarks = null) {
    const parsed = refs.flatMap(r => {
      const hit = parsePromptReferences(String(r));
      return hit.length ? hit : [{kind: 'img', target: String(r), number: null}];
    });
    const firstTarget = image_id || parsed.find(p => p.target)?.target || null;
    const img = this.findImage(firstTarget);
    if (!img) throw new Error(`找不到图像：${firstTarget || '当前无活动图像'}`);

    const decoded = await this.loadImageBitmap(img);
    if (!decoded) throw new Error(`无法解码图像像素：${img.name}`);

    const refNumbers = new Set(parsed.filter(p => p.number != null).map(p => p.number));
    const allMarks = snapshotMarks ?? this.getHumanMarks(img.id);
    const chosenMarks = refNumbers.size ? allMarks.filter(m => refNumbers.has(m.number)) : allMarks;

    const frame = this.imageRefOf({...img, width: decoded.width, height: decoded.height});
    const plan = planLazyPixelPayload(frame, chosenMarks);

    const renderCropBase64 = (sx, sy, sw, sh, dw, dh) => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(dw));
      canvas.height = Math.max(1, Math.round(dh));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(decoded.bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    };

    const images = [];
    // 1. Clean overview
    images.push({
      type: 'image',
      mimeType: 'image/png',
      data: renderCropBase64(0, 0, decoded.width, decoded.height, plan.overview.width, plan.overview.height),
    });
    // 2. Native-res ROI crops + pairwise union crop
    for (const crop of plan.crops) {
      images.push({
        type: 'image',
        mimeType: 'image/png',
        data: renderCropBase64(crop.x, crop.y, crop.width, crop.height, crop.width, crop.height),
      });
    }

    const manifest = {
      image: {id: img.id, name: img.name, width: decoded.width, height: decoded.height, revision: frame.revision},
      overview: plan.overview,
      crops: plan.crops,
      marks: plan.geometryManifest,
    };
    return {
      content: [{type: 'text', text: JSON.stringify(manifest)}, ...images],
    };
  }

  _setNodeDocumentation(args) {
    const result = setNodeDocumentation(this.project, args.node_id, args.documentation, {schemeId:args.scheme_id});
    if (result.changed) this.emitChange('node-documentation-updated', {nodeId:result.nodeId});
    return result;
  }

  /**
   * Handle MCP JSON-RPC requests arriving from real Ghostty CLI (`codex` / `agy` / `claude`).
   */
  async _handleMcpRequest(payload) {
    const method = payload?.method;
    const params = payload?.params || {};
    if (method === 'tools/list') {
      return {tools: V2_MCP_TOOLS};
    }
    if (method !== 'tools/call') {
      throw new Error(`不支持的 MCP 方法：${method}`);
    }
    const name = params.name;
    const args = params.arguments || {};

    if (issueTools.some(tool => tool.name === name)) return issueToolCall(this, name, args);
    switch (name) {
      case 'compile_rust_operator': {
        if (typeof args.code !== 'string' || !args.code.trim()) throw new Error('需要 Rust 算子源码');
        try {
          const result = await invoke('compile_rust_operator', {code: args.code});
          return {content: [{type: 'text', text: JSON.stringify(result)}]};
        } catch (error) {
          return {isError: true, content: [{type: 'text', text: String(error?.message || error)}]};
        }
      }
      case 'review_node_documentation': {
        const nodes = reviewNodeDocumentation(this.project.purposeScheme, args.node_id);
        return {content:[{type:'text', text:JSON.stringify(nodes)}]};
      }
      case 'register_documentation_figure': {
        const caption = typeof args.caption === 'string' ? args.caption.trim() : '';
        if (!caption || /[\]\r\n]/.test(caption)) throw Error('图注须为单行文字，不能包含 ]');
        if (typeof args.png_base64 !== 'string' || !args.png_base64.trim()) throw Error('需要 PNG 的 base64 内容');
        let raw;
        try {
          raw = atob(args.png_base64.trim());
        } catch {
          throw Error('PNG base64 编码无效');
        }
        const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
        if (bytes.length > 8 * 1024 * 1024) throw Error('单张说明配图不能超过 8 MiB');
        if (bytes.length < 8 || ![137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) throw Error('配图须为 PNG 文件');
        const resource = await addProjectResource(this.project, {name:args.name, mime:'image/png', bytes:bytes.buffer});
        return {content:[{type:'text', text:JSON.stringify({sha256:resource.sha256, markdown:`![${caption}](agentcv-figure:${resource.sha256})`})}]};
      }
      case 'set_node_documentation': {
        const result = this._setNodeDocumentation(args);
        return {content:[{type:'text', text:JSON.stringify(result)}]};
      }
      case 'update_scheme_node': {
        const project = this.project;
        const node = project.purposeScheme?.operatorGraph?.nodes?.find(item => item.id === args.node_id);
        if (!node) throw new Error(`找不到方案节点：${args.node_id || ''}`);
        const patch = {};
        for (const field of ['language', 'code', 'parameters', 'documentation', 'title']) {
          if (args[field] !== undefined) patch[field] = args[field];
        }
        if ('code' in patch && !('language' in patch)) patch.language = 'rust';
        if ('language' in patch && !['rust', 'python'].includes(patch.language)) throw new Error('language 须为 rust 或 python');
        for (const field of ['code', 'documentation', 'title']) {
          if (field in patch && typeof patch[field] !== 'string') throw new Error(`${field} 须为字符串`);
        }
        if ('parameters' in patch && (!patch.parameters || typeof patch.parameters !== 'object' || Array.isArray(patch.parameters))) {
          throw new Error('parameters 须为对象');
        }
        validateNodeDocumentation(patch.documentation);
        if (Object.keys(patch).length === 1 && 'documentation' in patch) {
          this._setNodeDocumentation(args);
        } else if (Object.keys(patch).length) {
          project.mutate('scheme_node_updated', () => {
            Object.assign(node, structuredClone(patch));
            project.stale('Purpose 方案改变');
          }, {nodeId: node.id});
          this.emitChange('scheme-node-updated', {nodeId: node.id});
        }
        return {content: [{type: 'text', text: JSON.stringify({ok: true, node_id: node.id, language: node.language || 'python'})}]};
      }
      case 'reload_project': {
        const res = await this.reloadProject();
        return {content: [{type: 'text', text: JSON.stringify(res)}]};
      }
      case 'get_project_context': {
        const img = this.activeImage();
        const marks = img ? this.getHumanMarks(img.id) : [];
        const ex = this.ontologyExceptions();
        const status = projectSchemeStatus(this.project);
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              project: this.projectTitle,
              path: this.projectPath,
              imageCount: (this.project.data.images || []).length,
              activeImage: img ? {id: img.id, name: img.name, width: img.width, height: img.height} : null,
              humanMarks: marks.map(m => ({number: m.number, token: formatQuoteToken({kind: 'roi', imageName: img?.name, number: m.number}), geometry: m.geometry, label: m.label})),
              projection:this.projection,
              schemeNodes:(this.project.purposeScheme?.operatorGraph?.nodes || []).map(node => ({
                id:node.id,title:purposeNodeTitle(this.project.purposeScheme,node),kind:node.kind,
              })),
              schemeEdges:(this.project.purposeScheme?.operatorGraph?.edges || []).map(({from,to}) => ({from,to})),
              schemeStatus: status.label,
              directive: this.directive,
              ontologyRevision: ex.revision,
              ontologyMissing: ex.missing,
              ontologyHasPending: ex.hasPending,
              ontologyExceptions: {conflict: ex.conflict, unsettled: ex.unsettled, unverified: ex.unverified},
            }),
          }],
        };
      }
      case 'resolve_visual_ref':
        return this.materializeVisualRef(args);
      case 'annotate_overlay': {
        const img = this.findImage(args.image_id);
        if (!img) throw new Error(`找不到图像：${args.image_id || '当前无图'}`);
        const turnId = args.turn_id || `t${(this.agentTurns.get(img.id)?.length || 0) + 1}`;
        const shapes = (args.shapes || []).map((s, idx) => ({
          id: s.id || `a${idx + 1}`,
          label: s.label || `a${idx + 1}`,
          geometry: normalizeAgentGeometry(s),
        }));
        const subjects = [this.imageRefOf(img)];
        const outputs = [{id: `vec-${turnId}`, layer: LAYER_KIND.L2, kind: 'vector', shapes}];
        let registration = null;
        if (args.compare_image_id) {
          const cmp = this.findImage(args.compare_image_id);
          if (cmp) {
            subjects.push(this.imageRefOf(cmp));
            if (cmp.width === img.width && cmp.height === img.height) {
              registration = {kind: 'similarity', verified: true, scale: 1};
            }
          }
        }
        if (args.raster_data_url) {
          outputs.unshift({
            id: `ras-${turnId}`,
            layer: LAYER_KIND.L4,
            kind: 'raster',
            dataURL: args.raster_data_url,
            width: img.width,
            height: img.height,
            semanticType: args.raster_semantic || 'binary-mask',
            registration: args.common_grid ? {kind: 'identity', verified: true, offsetX: 0, offsetY: 0} : {kind: 'warp', verified: false},
          });
        }
        const decision = this.deliverVisualBundle({
          trigger: 'ASYNC',
          bundle: {
            turnId,
            summary: args.summary || '',
            base: this.imageRefOf(img),
            subjects,
            registration,
            origin: {
              projectId: this.project.data?.id || 'local',
              tabId: 'main',
              paneId: 'primary',
              base: this.imageRefOf(img),
              navEpoch: this.navEpoch,
              intentEpoch: this.intentEpoch,
              presentationSlot: this.presentationSlot,
            },
            outputs,
          },
        });
        if (decision.disposition === 'ERROR') throw new Error(decision.reason);
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              ok: true,
              turnId,
              token: `[overlay:${turnId}]`,
              disposition: decision.disposition,
              layout: decision.layout || 'CHIP',
              shapeCount: shapes.length,
            }),
          }],
        };
      }
      case 'focus_viewport': {
        const res = this.handleTerminalLinkJump(args.target);
        return {content: [{type: 'text', text: JSON.stringify(res)}]};
      }
      case 'get_ontology': {
        const ex = this.ontologyExceptions();
        const state = understandingState(this.project || {});
        const marks = [];
        for (const img of this.project.data.images || []) {
          for (const mark of this.getHumanMarks(img.id)) {
            marks.push({
              image: img.name,
              token: formatQuoteToken({kind: 'roi', imageName: img.name, number: mark.number}),
              label: mark.label || '',
              kind: mark.geometry?.kind || '',
            });
          }
        }
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              revision: ex.revision,
              auditStatus: ex.auditStatus,
              directive: this.directive,
              missing: ex.missing,
              hasPending: ex.hasPending,
              exceptions: {conflict: ex.conflict, unsettled: ex.unsettled, unverified: ex.unverified},
              content: state.current?.content || null,
              pending: state.pending || null,
              canvasMarks: marks.slice(0, 60),
              schemaHint: ONTOLOGY_SCHEMA_HINT,
            }),
          }],
        };
      }
      case 'propose_ontology': {
        const state = understandingState(this.project || {});
        const expectedRevision = args.expected_revision ?? state.revision;
        let nextContent;
        if (args.patch !== undefined) {
          const base = state.pending?.content || state.current?.content || null;
          nextContent = mergeOntologyDraft(base, args.patch);
        } else if (args.content !== undefined) {
          nextContent = normalizeFullOntologyContent(args.content);
        } else if (typeof args.content_json === 'string') {
          let parsed;
          try { parsed = JSON.parse(args.content_json); } catch { throw new Error('content_json 不是有效 JSON'); }
          nextContent = normalizeFullOntologyContent(parsed);
        } else {
          throw new Error('请提供 patch、content 或 content_json');
        }
        assertOntologyPayload(nextContent);
        const proposal = proposeUnderstanding(this.project, nextContent, {
          expectedRevision,
          reason: args.reason,
          actor: 'agent',
        });
        this.emitChange('ontology-changed', {proposalId: proposal.id, action: 'proposed'});
        const saved = await this._autoPersistOntology();
        this.emitChange('toast', {level: 'info', text: `Agent 已提交本体草案，按 ⌘O 核对确认${saved?.ok ? '（已自动保存）' : ''}`});
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              ok: true,
              proposalId: proposal.id,
              baseRevision: proposal.baseRevision,
              impact: proposal.impact,
              entryCount: understandingEntries(proposal.content).length,
              saved: Boolean(saved?.ok),
              nextAction: '已保存为待核对草案；请提示用户在本体视图 (⌘O) 核对并确认采用，勿代人确认。',
            }),
          }],
        };
      }
      case 'run_inspection': {
        const scope = args.scope ?? 'current';
        if (!['current','dataset'].includes(scope)) throw Error('scope 应为 current 或 dataset');
        if (scope === 'dataset' && args.image_id != null) throw Error('全图集运行不接受 image_id');
        const image = args.image_id == null ? this.activeImage() :
          this.project.data.images.find(item => item.id === args.image_id);
        if (scope === 'current' && !image) throw Error('没有找到待检图像');
        const project = this.project;
        const res = await this.runInspection(scope, {preserveView:true, diagnostics:false, imageId:args.image_id});
        if (this.project !== project) throw Error('项目已切换');
        if (res.ok) {
          res.result = scope === 'current' ? await this.inspectionResult(image) : this.getDatasetSummary();
          if (scope === 'dataset') res.cancelled = Boolean(this.batchRunSummary?.cancelled);
        }
        return {isError:!res.ok, content:[{type:'text',text:JSON.stringify(res)}]};
      }
      case 'get_inspection_result': {
        const image = args.image_id == null ? this.activeImage() : this.project.data.images.find(i => i.id === args.image_id);
        if (!image) throw Error('没有找到指定图像');
        const report = await this.inspectionResult(image,args.node_id);
        if (!report) throw Error('此图尚无检测记录');
        return {content:[{type:'text',text:JSON.stringify(report)}]};
      }
      case 'save_project': {
        if (this.busy) throw Error('检测仍在运行，完成后可保存');
        if (!this.projectPath && !args.path) throw Error('首次保存需要 .agentcv 绝对路径');
        if (this.projectPath && args.path && this.projectPath !== args.path) throw Error('当前工程已有保存路径');
        const res = await this.saveProject(this.projectPath ? null : args.path);
        return {isError:!res.ok, content:[{type:'text',text:JSON.stringify(res)}]};
      }
      case 'open_projection': {
        const res = this.setProjection(args.view || 'stage');
        return {content: [{type: 'text', text: JSON.stringify(res)}]};
      }
      default:
        throw new Error(`未知 AgentCV MCP 工具：${name}`);
    }
  }
}
