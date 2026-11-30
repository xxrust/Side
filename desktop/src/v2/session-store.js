/**
 * AgentCV v2 Session Command Boundary & Local MCP/CLI Dispatcher.
 *
 * Owns project state, non-destructive L1/L2/L3/L4 visual layers, monotonic #n anchors,
 * presentation routing, and `/command` + MCP tool execution — completely independent of DOM.
 */

import {invoke, isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {Workspace} from '../workspace.js';
import {decode, decodeBytes} from '../image.js';
import {compactProjectForSave} from '../project-serialization.js';
import {projectSchemeStatus} from '../purpose-project-status.js';
import {understandingState, understandingEntries} from '../project-understanding.js';
import {auditSchemeUnderstanding} from '../semantic-scheme.js';
import {runDatasetScheme, runPurposeScheme} from '../algorithm-workspace.js';
import {extractVectorOverlay} from '../node-output-view.js';
import {createNativeSessionExecutor} from '../native-session-bridge.js';
import {
  decidePresentation,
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

function uid() {
  return globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export const V2_MCP_TOOLS = [
  {
    name: 'get_project_context',
    description: '获取当前 AgentCV 项目摘要、活动图像、人类标注列表 (#1, #2...)、方案状态与未决异常。',
    inputSchema: {type: 'object', properties: {}},
    annotations: {readOnlyHint: true, openWorldHint: false},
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
    annotations: {readOnlyHint: true, openWorldHint: false},
  },
  {
    name: 'annotate_overlay',
    description: '在指定原图上以非破坏性 L2 Agent 叠层（青瓷虚线 a1, a2...）添加矢量标注或派生对比视图。绝不改写 L0 原图或 L1 人类标注，并严格按确定性呈现路由展示。',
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
              kind: {type: 'string', enum: ['rect', 'polygon', 'line', 'point', 'measure']},
              min: {type: 'object'},
              max: {type: 'object'},
              p: {type: 'object'},
              ends: {type: 'array'},
              vertices: {type: 'array'},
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
    description: '读取项目本体规格（对象、关系、物理量测、缺陷分类、验收条件与未决异常）。',
    inputSchema: {type: 'object', properties: {}},
    annotations: {readOnlyHint: true, openWorldHint: false},
  },
  {
    name: 'run_inspection',
    description: '执行当前方案的真实 Python/Rust 检测（scope: "current" 单件试算 或 "dataset" 全图集回归）。',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {type: 'string', enum: ['current', 'dataset'], default: 'current'},
      },
    },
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
];

export class SessionStore extends EventTarget {
  constructor() {
    super();
    this.project = new Workspace();
    this.projectPath = null;
    this.projectTitle = '未命名项目';
    this.bridgeInfo = null;
    this.cliInfo = null;
    this.busy = false;
    this.directive = null; // null | 'define' | 'implement' | 'verify'

    // Active projection: 'stage' | 'graph' | 'ontology' | 'matrix' | 'history'
    this.projection = 'stage';
    this.projectionFilter = null;

    // Non-destructive layer state keyed by imageId
    this.allocator = new AnchorAllocator();
    this.humanMarks = new Map(); // imageId -> Mark[]
    this.undoStack = [];
    this.redoStack = [];
    this.agentTurns = new Map(); // imageId -> TurnLayer[]
    this.activeTurnByImage = new Map(); // imageId -> turnId
    this.pinnedTurnIds = new Set();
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
    this._wireWorkspaceStorage();
  }

  _wireWorkspaceStorage() {
    if (isTauri()) {
      this.project.nativePipelineExecute = request => invoke('execute_native_pipeline', {request});
      this.project.configureImageStore({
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
      this.project.configureImageStore({decode, decodeBytes});
    }
  }

  emitChange(kind = 'change', detail = {}) {
    this.dispatchEvent(new CustomEvent(kind, {detail}));
    if (kind !== 'change') {
      this.dispatchEvent(new CustomEvent('change', {detail: {kind, ...detail}}));
    }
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
        const {requestId, channel, payload} = event.payload || {};
        if (!requestId) return;
        let reply;
        try {
          if (channel === 'mcp') {
            reply = await this._handleMcpRequest(payload);
          } else {
            reply = await this.executeSlashCommand(payload?.raw || payload?.command || 'status');
          }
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
    const key = `${this.project.epoch}:${img.id}`;
    if (this.decodedCache.has(key)) return this.decodedCache.get(key);
    let dataURL = img.dataURL || img.dataUrl;
    if (!dataURL && typeof this.project.readImageAsset === 'function') {
      dataURL = await this.project.readImageAsset(img.id);
    }
    if (!dataURL) return null;
    const decoded = await decode(dataURL);
    const entry = {dataURL, bitmap: decoded.image || decoded.bitmap || decoded, width: decoded.width || img.width, height: decoded.height || img.height};
    this.decodedCache.set(key, entry);
    return entry;
  }

  selectImage(imageId, {fromUser = true} = {}) {
    const img = this.findImage(imageId);
    if (!img) return null;
    if (this.project.data.activeId !== img.id) {
      this.project.data.activeId = img.id;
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
    const list = [...this.getHumanMarks(img.id), mark];
    this.humanMarks.set(img.id, list);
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
    }
    this.undoStack.push(op);
    this.emitChange('marks-changed', {imageId: op.imageId});
    return true;
  }

  /**
   * L3 Deterministic Algorithm Vector Overlay for active image.
   */
  getAlgorithmOverlayForImage(imageId) {
    const runs = this.project.data?.algorithmRuns || [];
    for (let i = runs.length - 1; i >= 0; i--) {
      const r = runs[i];
      const matchesImg =
        r.workpieceUnit?.imageIds?.includes(imageId) ||
        r.sourceBinding?.imageId === imageId ||
        r.imageId === imageId;
      if (!matchesImg) continue;
      const ov = extractVectorOverlay(r);
      if (ov) return {runId: r.runId, nodeId: r.schemeNodeId, overlay: ov, status: r.status};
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

    // Always persist L2 vector outputs regardless of presentation decision (Store != Present)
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
        if (decision.disposition === 'APPLY') {
          this.activeTurnByImage.set(baseImg.id, turnEntry.turnId);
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

    if (decision.disposition === 'APPLY' || decision.disposition === 'OPEN_TAB') {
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
      else if (e.state === 'unresolved' || e.kind === 'questions') unsettled++;
      else if (e.state === 'unverified') unverified++;
    }
    if (state.pending) unsettled++;
    if (audit?.status === 'DRIFTED') conflict++;
    else if (audit?.status === 'UNBOUND' && this.project.purposeScheme?.operatorGraph?.nodes?.length) unverified++;
    return {
      conflict,
      unsettled,
      unverified,
      total: conflict + unsettled + unverified,
      revision: state.revision || 0,
      auditStatus: audit?.status || 'NONE',
      entries,
    };
  }

  /**
   * Project lifecycle operations (invoked via /commands or ⌘K, ZERO top-bar CRUD buttons).
   */
  async openProjectByPath(path) {
    if (!isTauri()) throw new Error('浏览器预览模式不支持读取本地绝对路径，请拖入 .agentcv 文件夹或 JSON 文件');
    const loaded = await invoke('open_project_document', {path});
    return this._applyLoadedProject(loaded, loaded?.path || path);
  }

  async openProjectDialog() {
    if (!isTauri()) {
      this.emitChange('request-browser-file-open');
      return {text: '已弹出浏览器文件选择器'};
    }
    const loaded = await invoke('open_project', {directory: this.projectPath ? this.projectPath.replace(/\/[^/]+$/, '') : null});
    if (!loaded) return {text: '已取消打开项目'};
    return this._applyLoadedProject(loaded, loaded.path || loaded.directory || null);
  }

  async _applyLoadedProject(loaded, pathHint = null) {
    let data = loaded?.project || loaded?.data || loaded;
    if (typeof loaded?.content === 'string') {
      data = JSON.parse(loaded.content);
    }
    if (!data || typeof data !== 'object') throw new Error('无效的 .agentcv 项目结构');
    if (loaded?.root || loaded?.path || pathHint) {
      this.projectPath = loaded?.root || loaded?.path || pathHint;
    }
    if (this.projectPath && !data.workspaceRoot) {
      data.workspaceRoot = this.projectPath;
    }
    await this.project.load(data, decode);
    if (this.projectPath && typeof this.project.setWorkspaceRoot === 'function') {
      this.project.setWorkspaceRoot(this.projectPath);
    }
    this.projectTitle = data.name || (this.projectPath ? this.projectPath.split('/').filter(Boolean).pop().replace(/\.agentcv$/, '') : '已载入项目');
    this.decodedCache.clear();
    this.humanMarks.clear();
    this.agentTurns.clear();
    this.activeTurnByImage.clear();
    this.pendingChips = [];
    this.navEpoch++;
    this.layout = {mode: 'IN_PLACE', divider: 0.5, opacity: 0.45, rightImageId: null, raster: null, contactIds: null};
    this.emitChange('project-loaded', {title: this.projectTitle, path: this.projectPath, imageCount: (this.project.data.images || []).length});
    return {
      ok: true,
      title: this.projectTitle,
      path: this.projectPath,
      images: (this.project.data.images || []).length,
      text: `已打开项目「${this.projectTitle}」（${(this.project.data.images || []).length} 张图像）`,
    };
  }

  async newProject(name = '新视觉项目') {
    this.project = new Workspace();
    this._wireWorkspaceStorage();
    this.project.data.name = name;
    this.projectPath = null;
    this.projectTitle = name;
    this.decodedCache.clear();
    this.humanMarks.clear();
    this.agentTurns.clear();
    this.activeTurnByImage.clear();
    this.pendingChips = [];
    this.layout = {mode: 'IN_PLACE', divider: 0.5, opacity: 0.45, rightImageId: null, raster: null, contactIds: null};
    this.navEpoch++;
    this.emitChange('project-loaded', {title: this.projectTitle, path: null, imageCount: 0});
    return {ok: true, title: name, text: `已新建空白项目「${name}」。将图像直接拖入左侧视觉舞台，或在终端执行 /import。`};
  }

  async importLocalFiles(fileList) {
    const files = Array.from(fileList || []).filter(f => /\.(png|jpe?g|bmp|webp|tif|tiff)$/i.test(f.name));
    if (!files.length) return {ok: false, text: '未检测到可导入的图像文件'};
    let added = 0;
    for (const file of files) {
      const dataURL = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error || new Error('读取图像失败'));
        reader.readAsDataURL(file);
      });
      const decoded = await decode(dataURL);
      const id = uid();
      this.project.data.images.push({
        id,
        name: file.name,
        width: decoded.width,
        height: decoded.height,
        dataURL,
        sourcePath: file.path || file.name,
      });
      if (!this.project.data.activeId) this.project.data.activeId = id;
      added++;
    }
    this.project.dirty = true;
    this.navEpoch++;
    this.emitChange('project-loaded', {title: this.projectTitle, imageCount: this.project.data.images.length});
    return {ok: true, added, text: `已导入 ${added} 张图像，当前共 ${this.project.data.images.length} 张`};
  }

  async saveProject() {
    if (!isTauri()) {
      this.project.dirty = false;
      this.emitChange('saved');
      return {ok: true, text: '浏览器预览态已标记保存'};
    }
    const compacted = compactProjectForSave(this.project.data);
    const savedPath = await invoke('save_project_document', {
      content: JSON.stringify(compacted),
      path: this.projectPath || null,
    });
    if (!savedPath) return {ok: false, text: '已取消保存'};
    this.projectPath = savedPath;
    this.project.dirty = false;
    this.emitChange('saved', {path: savedPath});
    return {ok: true, path: savedPath, text: `项目已保存至 ${savedPath}`};
  }

  async runInspection(scope = 'current') {
    if (this.busy) return {ok: false, text: '当前已有检测任务正在运行'};
    if (!this.project.purposeScheme?.operatorGraph?.nodes?.length) {
      return {ok: false, text: '当前项目尚无已编译方案节点，请在终端让 Agent 建立方案'};
    }
    this.busy = true;
    this.emitChange('busy', {busy: true, scope});
    try {
      const executor = isTauri() ? createNativeSessionExecutor(invoke) : null;
      if (scope === 'dataset') {
        const res = await runDatasetScheme(this.project, {executor});
        this.emitChange('run-completed', {scope, result: res});
        const status = projectSchemeStatus(this.project);
        return {
          ok: true,
          scope,
          summary: status.label,
          text: `全图集实算完成：${status.dataset?.execution?.processed || 0}/${status.dataset?.execution?.total || 0}，相符 ${status.regression?.passed || 0} · 不符 ${status.regression?.failed || 0}`,
        };
      }
      const img = this.activeImage();
      const res = await runPurposeScheme(this.project, {
        executor,
        units: img ? [{id: uid(), imageIds: [img.id]}] : undefined,
      });
      this.emitChange('run-completed', {scope, result: res});
      return {ok: true, scope, text: `单件实算完成：${img?.name || '当前工件'}`};
    } finally {
      this.busy = false;
      this.emitChange('busy', {busy: false, scope});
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

  /**
   * Unified CLI / Slash command dispatcher — turns AgentCV into a true CLI-driven visual companion.
   */
  async executeSlashCommand(rawInput) {
    const trimmed = String(rawInput || '').trim();
    const parts = trimmed.replace(/^\//, '').split(/\s+/).filter(Boolean);
    const cmd = (parts[0] || 'help').toLowerCase();
    const argStr = parts.slice(1).join(' ').trim();

    switch (cmd) {
      case 'new-project':
      case 'new':
        return this.newProject(argStr || '新视觉项目');
      case 'open':
        return argStr ? this.openProjectByPath(argStr) : this.openProjectDialog();
      case 'save':
        return this.saveProject();
      case 'run':
        return this.runInspection('current');
      case 'batch':
        return this.runInspection('dataset');
      case 'stage':
      case 'view':
        return {...this.setProjection('stage'), text: '已返回主视觉画布'};
      case 'graph':
      case 'flow':
        return {...this.setProjection('graph'), text: '已全屏展开方案流程图（按 Esc 返回画布）'};
      case 'ontology':
      case 'onto':
        return {...this.setProjection('ontology'), text: '已全屏展开项目本体规格（按 Esc 返回画布）'};
      case 'matrix':
      case 'stats':
        return {...this.setProjection('matrix'), text: '已展开全图集实算矩阵与统计（按 Esc 返回画布）'};
      case 'history':
      case 'acceptance':
        return {...this.setProjection('history'), text: '已展开版本历史与验收状态'};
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
      case 'cv-help':
      case 'help':
      default:
        return {
          ok: true,
          text: [
            'AgentCV v2 CLI 指令（无需任何顶部按钮）：',
            '  /new-project [名称]  新建项目   /open [路径]   打开 .agentcv 项目',
            '  /save           保存工作区      /gc            清理孤儿资产并压缩',
            '  /run            单件试算        /batch         全图集回归实算',
            '  /graph (⌘G)     全屏流程图      /ontology (⌘O) 项目本体规格',
            '  /matrix (⌘4)    样本精度矩阵    /history (⌘5)  版本与验收历史',
            '  /focus <token>  跳到图像/ROI    /pin | /unpin  锁定/解锁当前视口',
            '  /define | /implement | /verify  切换单一工程 Agent 语境',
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
          this.selectImage(imgId, {fromUser: true});
          this.activeTurnByImage.set(imgId, hit.turnId);
          this.projection = 'stage';
          this.emitChange('presentation-applied', {turnId: hit.turnId});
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
        const num = Number(anchorPart);
        const hMark = Number.isInteger(num) ? this.getHumanMarks(img.id).find(m => m.number === num) : null;
        const aShape = (this.agentTurns.get(img.id) || []).flatMap(t => t.shapes).find(s => s.id === anchorPart || s.label === anchorPart);
        const g = hMark?.geometry || aShape?.geometry;
        if (g?.kind === 'rect') focusBounds = {minX: g.min.x, minY: g.min.y, maxX: g.max.x, maxY: g.max.y, width: g.max.x - g.min.x, height: g.max.y - g.min.y, cx: (g.min.x + g.max.x) / 2, cy: (g.min.y + g.max.y) / 2};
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
  async materializeVisualRef({refs = [], image_id = null} = {}) {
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
    const allMarks = this.getHumanMarks(img.id);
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

    switch (name) {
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
              schemeStatus: status.label,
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
          geometry: s.geometry || {
            kind: s.kind || 'rect',
            ...(s.min ? {min: s.min} : {}),
            ...(s.max ? {max: s.max} : {}),
            ...(s.p ? {p: s.p} : {}),
            ...(s.ends ? {ends: s.ends} : {}),
            ...(s.vertices ? {vertices: s.vertices} : {}),
          },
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
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              revision: ex.revision,
              auditStatus: ex.auditStatus,
              exceptions: {conflict: ex.conflict, unsettled: ex.unsettled, unverified: ex.unverified},
              content: state.current?.content || null,
            }),
          }],
        };
      }
      case 'run_inspection': {
        const res = await this.runInspection(args.scope || 'current');
        return {content: [{type: 'text', text: JSON.stringify(res)}]};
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
