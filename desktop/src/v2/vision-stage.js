/**
 * AgentCV v2 Precision Optical Vision Stage.
 *
 * - Default 1-Up full-bleed optical viewport (zero wasted empty output pane).
 * - Non-destructive L0 -> L4 -> L3 -> L2 -> L1 canvas pipeline.
 * - Direct L1 human drawing with source-pixel geometry and Q to quote to Ghostty.
 * - L2 Agent turn-scoped overlays (100% active / 20% prev ghost / archived) + Adopt to L1.
 * - L3 Algorithm vector_overlay (Emerald/Crimson) + L4 BLEND (45%) & CURTAIN (50% wipe).
 * - SPLIT 2-Up comparison (only when 2 distinct subjects or unregistered warp) + PiP Loupe + Edge Locator.
 * - Collapsible sample filmstrip (⌘B / CONTACT mode).
 */

import {paintStructuredOverlay} from './structured-overlay.js';
import {loadRaster, pixelReading, wheelScale, zoomAt} from './image-pixels.js';
import {formatQuoteToken} from './visual-ref-protocol.js';
import {circleThroughThreePoints, rectCorners, markHandles, reshapeMark} from './mark-geometry.js';
import {openMarkEditor} from './mark-editor.js';
import {IssuePanel} from './issue-panel.js';
import {isValidGeometry} from './co-annotation-router.js';
import {blurNonModalButton, isEditableTarget, isInsideModalOrPopover} from './keyboard-guards.js';

const ANNOTATION_TOOLS = [
  ['select', '选择', '选择/拖动手柄调整标注', 'v'],
  ['point', '点', '单击标定关键点/角点/圆心/微缺陷中心', 'k'],
  ['line', '直线', '两点拖拽标定直边并测距/倾角', 'l'],
  ['arrow', '箭头', '从箭尾拖到要指出的位置', 'a'],
  ['polyline', '折线', '逐点标定非闭合边缘/裂纹，双击或回车完成', 'e'],
  ['rect', '矩形框', '拖拽矩形框圈定 ROI 区域', 'r'],
  ['polygon', '多边形', '逐点标定闭合轮廓，双击或回车完成', 'p'],
  ['circle', '圆', '依次点选圆周上三个点，第三点完成圆', 'c'],
];

const TOOL_ICON_SVG = {
  select: '<path d="m6 3.5 12 7.8-5.6 1.3-2.5 5.9Z"/>',
  point: '<path d="M12 3v5M12 16v5M3 12h5M16 12h5"/><circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none"/>',
  arrow: '<path d="M4 20 19 5M10 5h9v9"/>',
  line: '<path d="M6.6 17.4 17.4 6.6"/><circle cx="5.2" cy="18.8" r="2"/><circle cx="18.8" cy="5.2" r="2"/>',
  polyline: '<path d="M4 17.5 9.5 7.5 15 14.5 20 6"/><circle cx="4" cy="17.5" r="1.7" fill="currentColor" stroke="none"/><circle cx="9.5" cy="7.5" r="1.7" fill="currentColor" stroke="none"/><circle cx="15" cy="14.5" r="1.7" fill="currentColor" stroke="none"/><circle cx="20" cy="6" r="1.7" fill="currentColor" stroke="none"/>',
  rect: '<rect x="4" y="5.5" width="16" height="13" rx="1.2"/>',
  polygon: '<path d="M12 3.5 20 9.2 17 19.5H7L4 9.2Z" fill="currentColor" fill-opacity="0.16" stroke="none"/><path d="M12 3.5 20 9.2 17 19.5H7L4 9.2Z"/>',
  circle: '<circle cx="12" cy="12" r="7.8"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
};

function toolGlyph(id) {
  return `<svg class="v2-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${TOOL_ICON_SVG[id] || ''}</svg>`;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function hitsGeometry(g, pt, scale) {
  if (!isValidGeometry(g)) return false;
  const pad = 8 / scale;
  if (g.kind === 'point') return distance(pt, g.p) <= 10 / scale;
  if (g.kind === 'circle') return distance(pt, g.center) <= g.r + pad;
  const path = g.kind === 'rect' ? rectCorners(g) : g.vertices || g.ends;
  const closed = g.kind === 'polygon' || g.kind === 'rect';
  let inside = false;
  for (let i = closed ? 0 : 1; i < path.length; i++) {
    const a = path.at(i - 1), b = path[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.min(1, Math.max(0, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lengthSquared)) : 0;
    if (Math.hypot(pt.x - a.x - t * dx, pt.y - a.y - t * dy) <= pad) return true;
    if (closed && (a.y > pt.y) !== (b.y > pt.y) && pt.x < a.x + (pt.y - a.y) * dx / dy) inside = !inside;
  }
  return inside;
}

function dragGeometry({kind, start, end}) {
  if (kind === 'rect') {
    return {
      kind,
      min: {x: Math.min(start.x, end.x), y: Math.min(start.y, end.y)},
      max: {x: Math.max(start.x, end.x), y: Math.max(start.y, end.y)},
    };
  }
  return {kind, ends: [start, end]};
}

function translateGeometry(g, from, to) {
  const move = p => ({x: p.x + (to.x - from.x), y: p.y + (to.y - from.y)});
  switch (g.kind) {
    case 'point': return {...g, p: move(g.p)};
    case 'circle': return {...g, center: move(g.center)};
    case 'rect': return {...g, min: move(g.min), max: move(g.max)};
    case 'polygon':
    case 'polyline': return {...g, vertices: g.vertices.map(move)};
    default: return {...g, ends: g.ends.map(move)};
  }
}

const COLOR = Object.freeze({
  bg: '#090b0e',
  l1Stroke: '#eab308',
  l1Fill: 'rgba(234, 179, 8, 0.10)',
  l2Stroke: '#f472b6',
  l2Fill: 'rgba(244, 114, 182, 0.14)',
  l3Pass: '#34d399',
  l3Fail: '#f87171',
  l3Neutral: '#a78bfa',
  crosshair: 'rgba(148, 163, 184, 0.28)',
});

const STEP_ARTIFACT_LABEL = {
  overlay: '叠加结果', model_view: '模型拟合', search_view: '搜索视图', edge_view: '边缘检测',
  edge_profiles: '边缘剖面', details: '细节放大', decision_trials: '判定试验', model_clearance: '间隙模型',
  radius_trials: '圆角拟合', candidate_trials: '候选拟合', shared_overlay: '定位叠加', shared_gray: '灰度图',
  unweld_overlay: '焊缝环带', unweld_output: '环带输出',
};

function stepButton(label, active, action) {
  const button = el('button', 'v2-step-pill', label);
  button.type = 'button';
  button.classList.toggle('is-active', active);
  button.setAttribute('aria-pressed', String(active));
  button.onclick = action;
  return button;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export class VisionStage {
  constructor({store, onQuoteToken, onRequestFocusTerminal, onRunCurrent, onRunStep, onIssueTask}) {
    this.store = store;
    this.onQuoteToken = onQuoteToken;
    this.onRunCurrent = onRunCurrent;
    this.onRunStep = onRunStep;
    this.onRequestFocusTerminal = onRequestFocusTerminal;
    this._runCurrentPending = false;

    this.root = el('section', 'v2-stage');
    this.root.tabIndex = 0;
    this.root.setAttribute('aria-label', '视觉仪器主画布');

    this.stepBar = el('nav', 'v2-stepbar');
    this.stepBar.setAttribute('aria-label', '阶段渲染');
    this.stepBar.hidden = true;
    this.canvasWrap = el('div', 'v2-canvas-wrap');
    this.canvas = el('canvas', 'v2-canvas');
    this.canvasWrap.append(this.canvas);

    // Empty state reticle (zero CRUD buttons — CLI & drag-drop driven)
    this.emptyState = el('div', 'v2-empty-stage');
    this.emptyState.innerHTML = `
      <div class="v2-reticle">
        <div class="v2-reticle-mark"></div>
        <p class="v2-reticle-title">拖入图像或 <code>.agentcv</code> 项目</p>
        <p class="v2-reticle-sub">或在右侧 Ghostty 终端执行 <code>/open</code> · <code>/new-project</code> · <code>⌘K</code></p>
      </div>
    `;
    this.canvasWrap.append(this.emptyState);

    // Floating accessories (only mounted when active: Split badge, PiP Loupe, Offscreen Locator, Adopt pill)
    this.overlayHud = el('div', 'v2-stage-hud');
    this.canvasWrap.append(this.overlayHud);

    // Collapsible sample filmstrip (hidden by default unless ⌘B or CONTACT mode)
    this.filmstrip = el('div', 'v2-filmstrip');
    this.filmstrip.hidden = true;
    this.filmstripVisible = false;

    this.telemetry = el('footer', 'v2-telemetry');
    this.keybar = el('div', 'v2-keybar');
    this.keybar.setAttribute('aria-label', '常用快捷键速查');
    this.keybarVisible = true;
    try { this.keybarVisible = globalThis.localStorage?.getItem('agentcv-v2-keybar') !== 'hidden'; } catch { /* ignore */ }
    this.showToolHints = false;
    this._buildKeybar();
    this.root.append(this.stepBar, this.canvasWrap, this.filmstrip, this.telemetry, this.keybar);

    this.ctx = this.canvas.getContext('2d');
    this.camera = {x: 0, y: 0, scale: 1, fitted: true};
    this.rightCamera = {x: 0, y: 0, scale: 1, fitted: true};
    this.tool = 'select';
    this.selectedMarkId = null;
    this.selectedAgentShape = null;
    this.hoverHighlight = null; // transient hover preview from Ghostty link
    this.draft = null;
    this.markDrag = null;
    this.panDrag = null;
    this.curtainDrag = false;
    this.cursorSource = null;
    this.cursorSample = null;
    this.primaryFrame = null;
    this.externalFrame = null;
    this.externalReturnCamera = null;
    this.rightFrame = null;
    this.stepFrame = null;
    this.mediaRevision = 0;
    this.rasterBitmap = null;
    this.pixelProbeCanvas = document.createElement('canvas');
    this.pixelProbeCanvas.width = this.pixelProbeCanvas.height = 1;
    this.pixelProbeCtx = this.pixelProbeCanvas.getContext('2d', {willReadFrequently: true});

    this.issuePanel = new IssuePanel(this, onIssueTask);
    this._buildTelemetry();
    this._bindEvents();
    this._bindStore();
    this._resizeObserver = new ResizeObserver(() => this.resizeAndPaint());
    this._resizeObserver.observe(this.canvasWrap);
  }

  _buildTelemetry() {
    this.coordEl = el('span', 'v2-tel-mono v2-tel-coord', '—, — px');
    this.pixelEl = el('span', 'v2-tel-mono v2-tel-dim v2-tel-pixel', '—');
    this.zoomEl = el('span', 'v2-tel-mono v2-tel-zoom', '100%');

    const leftGroup = el('div', 'v2-tel-group');
    leftGroup.append(this.coordEl, this.pixelEl, this.zoomEl);

    const toolGroup = el('div', 'v2-tel-group v2-tool-group');
    this.toolButtons = {};
    for (const [id, label, title, key] of ANNOTATION_TOOLS) {
      const b = el('button', 'v2-tel-btn v2-tool-icon-btn');
      b.type = 'button';
      b.innerHTML = toolGlyph(id);
      b.title = `${label} · ${title} (快捷键 ${key.toUpperCase()})`;
      b.setAttribute('aria-label', `${label} (${key.toUpperCase()})`);
      b.dataset.tool = id;
      b.onclick = () => this.setTool(id);
      this.toolButtons[id] = b;
      toolGroup.append(b);
    }

    const layerGroup = el('div', 'v2-tel-group');
    this.layerButtons = {};
    for (const [id, label, title] of [
      ['L1', '人工', '显示/隐藏人工标注层 (快捷键 1)'],
      ['L2', 'Agent', '显示/隐藏 Agent 叠层 (快捷键 2)'],
      ['L3', '算法', '显示/隐藏算法实算矢量层 (快捷键 3)'],
      ['L4', '掩膜', '显示/隐藏派生栅格/掩膜/卷帘层 (快捷键 4)'],
    ]) {
      const b = el('button', 'v2-tel-btn v2-layer-btn', label);
      b.type = 'button';
      b.title = title;
      b.dataset.layer = id;
      b.onclick = () => this.toggleLayer(id);
      this.layerButtons[id] = b;
      layerGroup.append(b);
    }

    const rightGroup = el('div', 'v2-tel-group');
    this.quoteBtn = el('button', 'v2-tel-btn v2-tel-accent');
    this.quoteBtn.type = 'button';
    this.quoteBtn.title = '将选中标注或原图引用到右侧终端 (快捷键 Q)';
    this.quoteBtn.hidden = true;
    this.quoteBtn.onclick = () => this.quoteSelectedOrImage();

    this.pinBtn = el('button', 'v2-tel-btn', '锁定');
    this.pinBtn.type = 'button';
    this.pinBtn.title = '锁定当前视口基准图（跳转新图时自动开对照视图）';
    this.pinBtn.onclick = () => {
      this.store.pinned = !this.store.pinned;
      this.store.emitChange('pin-changed', {pinned: this.store.pinned});
      this._syncTelemetryButtons();
    };

    const fitBtn = el('button', 'v2-tel-btn', '适屏');
    fitBtn.type = 'button';
    fitBtn.title = '缩放适配画布 (快捷键 F)';
    fitBtn.onclick = () => this.fit();

    const actualBtn = el('button', 'v2-tel-btn', '1:1');
    actualBtn.type = 'button';
    actualBtn.title = '原始像素 1:1 (快捷键 0)';
    actualBtn.onclick = () => this.zoomActual();

    const stripBtn = el('button', 'v2-tel-btn', '图集');
    stripBtn.type = 'button';
    stripBtn.title = '显隐底部样本胶片条 (快捷键 ⌘B)';
    stripBtn.onclick = () => this.toggleFilmstrip();

    this.keysBtn = el('button', 'v2-tel-btn', '?');
    this.keysBtn.type = 'button';
    this.keysBtn.title = '显隐底部快捷键速查栏 (快捷键 ? / 命令 /keys)';
    this.keysBtn.onclick = () => this.toggleKeybar();

    rightGroup.append(this.quoteBtn, this.pinBtn, fitBtn, actualBtn, stripBtn, this.keysBtn);
    this.telemetry.append(leftGroup, toolGroup, layerGroup, rightGroup);
    this._syncTelemetryButtons();
  }

  _buildKeybar() {
    const items = [
      ['[ / ]', '切图'],
      ['Space', '运行'],
      ...(this.showToolHints ? [['M', '标记问题图'], ['Enter', '选图归组']] : []),
      ...(this.showToolHints ? ANNOTATION_TOOLS.map(([, label, , key]) => [key.toUpperCase(), label]) : []),
      ['Shift+画', '连标'],
      ['1-4', '图层'],
      ['Q', '引用'],
      ['F / 0', '缩放'],
      ['⌘G', '流程图'],
      ['⌘K', '命令'],
    ];
    const list = el('div', 'v2-keybar-list');
    for (const [k, label] of items) {
      const pair = el('span', 'v2-keybar-item');
      pair.append(el('kbd', '', k), document.createTextNode(label));
      list.append(pair);
    }
    const hideBtn = el('button', 'v2-keybar-close', '×');
    hideBtn.type = 'button';
    hideBtn.title = '收起快捷键栏（按 ? 或输入 /keys 再次显示）';
    hideBtn.onclick = () => this.toggleKeybar(false);
    this.keybar.replaceChildren(list, hideBtn);
    this.keybar.hidden = !this.keybarVisible;
  }

  toggleKeybar(force) {
    this.keybarVisible = typeof force === 'boolean' ? force : !this.showToolHints;
    this.showToolHints = this.keybarVisible;
    this._buildKeybar();
    try { globalThis.localStorage?.setItem('agentcv-v2-keybar', this.keybarVisible ? 'visible' : 'hidden'); } catch { /* ignore */ }
    this._syncTelemetryButtons();
    this.resizeAndPaint();
  }

  _syncTelemetryButtons() {
    for (const [id, b] of Object.entries(this.toolButtons)) {
      b.classList.toggle('is-active', this.tool === id);
      b.setAttribute('aria-pressed', String(this.tool === id));
    }
    const cleanInspection = Boolean(this.store.inspectionCleanView);
    for (const [id, b] of Object.entries(this.layerButtons)) {
      const mutedByRun = cleanInspection && (id === 'L1' || id === 'L2');
      const visible = Boolean(this.store.layerVisibility[id]) && !mutedByRun;
      b.classList.toggle('is-active', visible);
      b.classList.toggle('is-muted-by-run', mutedByRun && Boolean(this.store.layerVisibility[id]));
      b.setAttribute('aria-pressed', String(visible));
    }
    this.pinBtn.classList.toggle('is-active', Boolean(this.store.pinned));
    if (this.keysBtn) {
      this.keysBtn.classList.toggle('is-active', Boolean(this.keybarVisible));
      this.keysBtn.setAttribute('aria-pressed', String(Boolean(this.keybarVisible)));
    }
    const img = this.store.activeImage();
    this.quoteBtn.hidden = !img;
    const mark = this.selectedMarkId && img
      ? this.store.getHumanMarks(img.id).find(x => x.id === this.selectedMarkId)
      : null;
    this.quoteBtn.textContent = mark ? `引用 #${mark.number}` : '引用原图';
  }

  _bindStore() {
    const refresh = (targetBounds = null) => {
      const sync = this._syncMedia();
      const revision = this.mediaRevision;
      this._renderStepBar();
      this._renderHud();
      this.paint();
      sync.then(() => {
        if (revision !== this.mediaRevision) return;
        this._renderStepBar();
        this._renderFilmstrip();
        this._syncTelemetryButtons();
        this._renderHud();
        if (targetBounds && this.primaryFrame && !this.store.externalPreview) this.focusSourceBounds(targetBounds);
        else this.paint();
      });
    };
    this.store.addEventListener('project-loaded', () => {
      this.markEditor?.close();
      this._clearDrawing();
      this.camera.fitted = true;
      this.selectedMarkId = null;
      this.selectedAgentShape = null;
      refresh();
    });
    this.store.addEventListener('image-selected', () => {
      this.markEditor?.close();
      this._clearDrawing();
      this.camera.fitted = true;
      this.selectedMarkId = null;
      this.selectedAgentShape = null;
      refresh();
    });
    this.store.addEventListener('marks-changed', () => {
      this._syncTelemetryButtons();
      this._renderHud();
      this.paint();
    });
    this.store.addEventListener('presentation-applied', e => {
      const d = e.detail?.decision;
      if (this.store.layout.contactIds?.length) {
        this.filmstripVisible = true;
      }
      refresh(d?.camera === 'FIT_TARGET' ? d.targetBounds : null);
    });
    this.store.addEventListener('run-progress', e => {
      if (e.detail?.streamedImageId) {
        this._clearDrawing();
        this.camera.fitted = true;
        this.selectedMarkId = null;
        this.selectedAgentShape = null;
        refresh();
      } else if (e.detail?.scope === 'dataset') {
        this._renderHud();
      }
    });
    this.store.addEventListener('inspection-view-changed', () => {
      this._syncTelemetryButtons();
      this._renderHud();
      this.paint();
    });
    this.store.addEventListener('run-completed', () => refresh());
    this.store.addEventListener('step-changed', () => {
      this.camera.fitted = true;
      this._clearDrawing();
      this.selectedAgentShape = null;
      refresh();
    });
    this.store.addEventListener('external-preview-changed', async () => {
      const preview = this.store.externalPreview;
      this.externalFrame = null;
      if (preview) {
        this.externalReturnCamera ??= {...this.camera};
        this.camera.fitted = true;
        this._clearDrawing();
      } else if (this.externalReturnCamera) {
        this.camera = this.externalReturnCamera;
        this.externalReturnCamera = null;
      }
      this.emptyState.hidden = Boolean(preview || this.store.activeImage());
      this.coordEl.textContent = '—, — px';
      this.pixelEl.textContent = '—';
      this._renderHud();
      this.resizeAndPaint();
      if (!preview) return;
      try {
        const frame = await loadRaster(preview.dataURL);
        if (this.store.externalPreview !== preview) return;
        this.externalFrame = frame;
        this.resizeAndPaint();
      } catch {
        if (this.store.externalPreview === preview) {
          this.store.emitChange('toast', {level: 'warn', text: '画布无法解码此图像，可用系统预览打开'});
        }
      }
    });
    this.store.addEventListener('toggle-keybar', e => {
      const show = e.detail?.show;
      this.toggleKeybar(typeof show === 'boolean' ? show : undefined);
    });
    this.store.addEventListener('busy', () => this._renderHud());
  }

  async _syncMedia() {
    const revision = ++this.mediaRevision;
    const {store} = this;
    const img = store.activeImage();
    const {mode, rightImageId, raster} = store.layout;
    const nodeId = store.activeStepNodeId;
    const initialArtifact = this._activeArtifact(img && store.getStepViewForImage(img.id, nodeId));
    this.emptyState.hidden = Boolean(img || store.externalPreview);

    if (this.primaryFrameImage !== img) this.primaryFrame = null;
    if (!initialArtifact || this.stepFrame?.artifact.dataURL !== initialArtifact.dataURL) this.stepFrame = null;
    this.loadingStepFrame = Boolean(initialArtifact && !this.stepFrame);

    const readStepFrame = async () => {
      if (!img || nodeId == null) return null;
      if (!initialArtifact) await store.loadArchivedStep(img.id, nodeId).catch(() => {});
      if (revision !== this.mediaRevision) return null;
      const artifact = this._activeArtifact(store.getStepViewForImage(img.id, nodeId));
      if (!artifact) return null;
      const frame = this.stepFrame || await loadRaster(artifact.dataURL).catch(() => null);
      return frame ? {...frame, artifact} : null;
    };

    const right = img && store.activeStepNodeId == null && mode === 'SPLIT' && rightImageId && store.findImage(rightImageId);
    const rasterURL = img && store.activeStepNodeId == null && (mode === 'BLEND' || mode === 'CURTAIN') && raster?.dataURL;
    const [primaryFrame, rightFrame, rasterFrame, stepFrame] = await Promise.all([
      img ? store.loadImageBitmap(img).catch(() => null) : null,
      right ? store.loadImageBitmap(right).catch(() => null) : null,
      rasterURL ? loadRaster(rasterURL).catch(() => null) : null,
      readStepFrame(),
    ]);
    if (revision !== this.mediaRevision) return;
    this.primaryFrame = primaryFrame;
    this.primaryFrameImage = img;
    this.rightFrame = rightFrame;
    this.rasterBitmap = rasterFrame?.bitmap || null;
    this.stepFrame = stepFrame;
    this.loadingStepFrame = false;
    this.coordEl.textContent = '—, — px';
    this.pixelEl.textContent = '—';
    if (this.camera.fitted) this.fit(false);
  }

  _activeArtifact(step) {
    return step?.artifacts.find(artifact => artifact.id === this.store.activeStepArtifactId) || step?.preferredArtifact;
  }

  _renderStepBar() {
    const {store} = this;
    const steps = store.getSchemeSteps();
    this.stepBar.hidden = !steps.length;
    if (!steps.length) return;

    const scroll = [...this.stepBar.querySelectorAll('.v2-stepbar-group')].map(group => group.scrollLeft);
    const focusKey = this.stepBar.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const imageId = store.activeImage()?.id;
    const nodeId = store.activeStepNodeId;
    const nodes = el('div', 'v2-stepbar-group');
    const original = stepButton('原图', nodeId == null, () => store.setActiveStep(null));
    original.dataset.key = 'original';
    nodes.append(original);
    let active;
    let compare;
    for (const step of steps) {
      const view = imageId && store.getStepViewForImage(imageId, step.id);
      const vectors = imageId && store.getAlgorithmOverlayForImage(imageId, step.id);
      const hasRender = view?.artifacts.length || vectors;
      const status = hasRender ? '可检视' : view ? '有执行记录' : '尚无执行记录';
      const button = stepButton(step.shortTitle, step.id === nodeId, () => store.setActiveStep(step.id));
      button.dataset.key = `node:${step.id}`;
      const dot = el('span', 'v2-step-dot');
      dot.dataset.state = hasRender ? 'ready' : view ? 'recorded' : 'idle';
      dot.setAttribute('aria-hidden', 'true');
      button.prepend(dot);
      button.title = `${step.title} · ${status}`;
      nodes.append(button);
      if (step.id === nodeId) active = view;
    }

    const outputs = el('div', 'v2-stepbar-group v2-stepbar-outputs');
    if (active?.artifacts.length) {
      const selected = this._activeArtifact(active);
      for (const artifact of active.artifacts) {
        const button = stepButton(STEP_ARTIFACT_LABEL[artifact.id] || artifact.label || artifact.id,
          artifact.id === selected?.id, () => store.setStepArtifact(artifact.id));
        button.dataset.key = `artifact:${artifact.id}`;
        outputs.append(button);
      }
      compare = stepButton('对照原图', store.stepCompareOriginal, () => store.toggleStepCompare());
      compare.dataset.key = 'compare';
    }
    const metric = el('span', 'v2-stepbar-metric', active?.summary || '');
    metric.title = active?.summary || '';
    this.stepBar.replaceChildren(nodes, outputs, ...(compare ? [compare] : []), metric);
    nodes.scrollLeft = scroll[0] || 0;
    outputs.scrollLeft = scroll[1] || 0;
    if (focusKey) {
      [...this.stepBar.querySelectorAll('button')].find(button => button.dataset.key === focusKey)?.focus({preventScroll: true});
    }
  }

  setTool(tool) {
    this.tool = tool;
    if (tool !== 'select' && this.store.inspectionCleanView) {
      this.store.setInspectionCleanView(false);
    }
    this._clearDrawing();
    this._syncTelemetryButtons();
    this.canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair';
    this.paint();
  }

  _clearDrawing() {
    this.draft = null;
    this.markDrag = null;
    this.store.activity.geometryDraft = false;
  }

  toggleLayer(layerId) {
    if ((layerId === 'L1' || layerId === 'L2') && this.store.inspectionCleanView) {
      this.store.inspectionCleanView = false;
      this.store.layerVisibility[layerId] = true;
    } else {
      this.store.layerVisibility[layerId] = !this.store.layerVisibility[layerId];
    }
    this._syncTelemetryButtons();
    this._renderHud();
    this.paint();
  }

  toggleFilmstrip(force) {
    this.filmstripVisible = typeof force === 'boolean' ? force : !this.filmstripVisible;
    this._renderFilmstrip();
    this.resizeAndPaint();
  }

  setHoverHighlight(spec) {
    this.hoverHighlight = spec;
    this.paint();
  }

  quoteSelectedOrImage() {
    const img = this.store.activeImage();
    if (!img) return;
    const marks = this.store.getHumanMarks(img.id);
    const sel = marks.find(m => m.id === this.selectedMarkId);
    const token = sel
      ? formatQuoteToken({kind: 'roi', imageName: img.name, number: sel.number})
      : formatQuoteToken({kind: 'img', imageName: img.name, id: img.id});
    this.store.stampOrigin();
    this.onQuoteToken?.(token, sel?.label);
  }

  _stepSplit() {
    return Boolean(!this.store.externalPreview && this.store.activeStepNodeId != null &&
      this.store.stepCompareOriginal && this.primaryFrame && this.stepFrame);
  }

  _stageMode() {
    if (this.store.externalPreview) return 'IN_PLACE';
    return this.store.activeStepNodeId != null ? (this._stepSplit() ? 'SPLIT' : 'IN_PLACE') : this.store.layout.mode;
  }

  _displayFrame() {
    if (this.store.externalPreview) return this.externalFrame;
    return this.stepFrame && !this._stepSplit() ? this.stepFrame : this.primaryFrame;
  }

  _stepCamera() {
    if (!this._stepSplit()) return this.camera;
    const left = this._paneBox('left');
    const right = this._paneBox('right');
    return {...this.camera,
      x: this.camera.x + (right.w - left.w + (this.primaryFrame.width - this.stepFrame.width) * this.camera.scale) / 2,
      y: this.camera.y + (this.primaryFrame.height - this.stepFrame.height) * this.camera.scale / 2,
    };
  }

  _pointerSurface(sx) {
    const right = this._paneBox('right');
    if (this._stepSplit() && sx >= right.x) return {frame: this.stepFrame, offsetX: right.x, cam: this._stepCamera()};
    return {frame: this._displayFrame(), offsetX: 0, cam: this.camera};
  }

  _canMarkAt(sx) {
    if (this.store.externalPreview || !this.primaryFrame) return false;
    if (this._stageMode() === 'SPLIT' && sx >= this._paneBox('left').w) return false;
    if (!this.stepFrame) return true;
    if (this._stepSplit()) return sx < this._paneBox('left').w;
    return this._stepMatchesOriginal();
  }

  _stepMatchesOriginal() {
    return this.stepFrame?.width === this.primaryFrame?.width && this.stepFrame?.height === this.primaryFrame?.height;
  }

  _paneBox(which = 'left') {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    if (this._stageMode() !== 'SPLIT') return {x: 0, y: 0, w, h};
    const splitX = Math.round(w * (this._stepSplit() ? 0.5 : this.store.layout.divider ?? 0.5));
    return which === 'left' ? {x: 0, y: 0, w: splitX, h} : {x: splitX + 1, y: 0, w: Math.max(1, w - splitX - 1), h};
  }

  fit(repaint = true) {
    const frame = this._displayFrame();
    if (!frame) return;
    const box = this._paneBox('left');
    const pad = 28;
    const comparison = this._stepSplit() ? this.stepFrame : frame;
    const scale = Math.max(0.05, Math.min(32,
      (box.w - pad * 2) / Math.max(frame.width, comparison.width),
      (box.h - pad * 2) / Math.max(frame.height, comparison.height),
    ));
    this.camera = {
      scale,
      x: box.w / 2 - (frame.width * scale) / 2,
      y: box.h / 2 - (frame.height * scale) / 2,
      fitted: true,
    };
    if (this.rightFrame && !this.store.externalPreview) {
      const rbox = this._paneBox('right');
      const rscale = Math.min((rbox.w - pad * 2) / Math.max(1, this.rightFrame.width), (rbox.h - pad * 2) / Math.max(1, this.rightFrame.height));
      this.rightCamera = {
        scale: Math.max(0.05, Math.min(32, rscale)),
        x: rbox.w / 2 - (this.rightFrame.width * rscale) / 2,
        y: rbox.h / 2 - (this.rightFrame.height * rscale) / 2,
        fitted: true,
      };
    }
    this._publishViewportMetrics();
    if (repaint) this.paint();
  }

  zoomActual() {
    const frame = this._displayFrame();
    if (!frame) return;
    const box = this._paneBox('left');
    this.camera = {
      scale: 1,
      x: box.w / 2 - frame.width / 2,
      y: box.h / 2 - frame.height / 2,
      fitted: false,
    };
    this._publishViewportMetrics();
    this.paint();
  }

  focusSourceBounds(bounds) {
    const frame = this.primaryFrame;
    if (!frame || !bounds || typeof bounds !== 'object') return;
    const rawW = Number.isFinite(bounds.width) ? bounds.width : bounds.maxX - bounds.minX;
    const rawH = Number.isFinite(bounds.height) ? bounds.height : bounds.maxY - bounds.minY;
    const cx = Number.isFinite(bounds.cx) ? bounds.cx : (bounds.minX + bounds.maxX) / 2;
    const cy = Number.isFinite(bounds.cy) ? bounds.cy : (bounds.minY + bounds.maxY) / 2;
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || !Number.isFinite(cx) || !Number.isFinite(cy)) {
      this.paint();
      return;
    }
    const box = this._paneBox('left');
    const targetW = Math.max(8, rawW);
    const targetH = Math.max(8, rawH);
    const scale = Math.max(0.1, Math.min(16, Math.min((box.w * 0.7) / targetW, (box.h * 0.7) / targetH)));
    if (!Number.isFinite(scale)) {
      this.paint();
      return;
    }
    this.camera = {
      scale,
      x: box.w / 2 - cx * scale,
      y: box.h / 2 - cy * scale,
      fitted: false,
    };
    this._publishViewportMetrics();
    this.paint();
  }

  screenToSource(sx, sy) {
    return {
      x: (sx - this.camera.x) / this.camera.scale,
      y: (sy - this.camera.y) / this.camera.scale,
    };
  }

  _clampSource(pt) {
    return {
      x: Math.max(0, Math.min(this.primaryFrame.width, pt.x)),
      y: Math.max(0, Math.min(this.primaryFrame.height, pt.y)),
    };
  }

  sourceToScreen(ix, iy, cam = this.camera, offsetX = 0) {
    return {
      x: offsetX + cam.x + ix * cam.scale,
      y: cam.y + iy * cam.scale,
    };
  }

  _publishViewportMetrics() {
    this.zoomEl.textContent = `${Math.round(this.camera.scale * 100)}%`;
    if (this.store.externalPreview) return;
    const box = this._paneBox('left');
    const tl = this.screenToSource(0, 0);
    const br = this.screenToSource(box.w, box.h);
    this.store.viewportMetrics = {
      visibleSourceRect: {minX: tl.x, minY: tl.y, maxX: br.x, maxY: br.y},
      cameraScale: this.camera.scale,
      paneWidth: box.w,
      paneHeight: box.h,
    };
  }

  resizeAndPaint() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(1, this.canvasWrap.clientWidth);
    const h = Math.max(1, this.canvasWrap.clientHeight);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    if (this.camera.fitted) this.fit(false);
    this._publishViewportMetrics();
    this.paint();
  }

  _bindEvents() {
    // Release button focus on non-modal stage controls so Space runs current image rather than re-clicking buttons.
    this.root.addEventListener?.('click', e => {
      blurNonModalButton(e.target, this.root);
    });

    // Drag-and-drop images or .agentcv.json directly onto Vision Stage
    this.canvasWrap.addEventListener('dragover', e => {
      e.preventDefault();
      this.canvasWrap.classList.add('is-dragover');
    });
    this.canvasWrap.addEventListener('dragleave', () => this.canvasWrap.classList.remove('is-dragover'));
    this.canvasWrap.addEventListener('drop', async e => {
      e.preventDefault();
      this.canvasWrap.classList.remove('is-dragover');
      const files = Array.from(e.dataTransfer?.files || []);
      const jsonFile = files.find(f => f.name.endsWith('.json'));
      if (jsonFile) {
        try {
          const parsed = JSON.parse(await jsonFile.text());
          await this.store._applyLoadedProject(parsed, jsonFile.path || jsonFile.name);
        } catch (err) {
          this.store.emitChange('toast', {level: 'error', text: `读取项目失败：${err.message}`});
        }
        return;
      }
      if (files.length) {
        const res = await this.store.importLocalFiles(files);
        this.store.emitChange('toast', {level: 'info', text: res.text});
      }
    });

    // Wheel zoom around cursor
    this.canvas.addEventListener('wheel', e => {
      if (!this._displayFrame()) return;
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const {frame, offsetX, cam} = this._pointerSurface(sx);
      const before = {x: (sx - offsetX - cam.x) / cam.scale, y: (sy - cam.y) / cam.scale};
      if (offsetX) {
        before.x += (this.primaryFrame.width - frame.width) / 2;
        before.y += (this.primaryFrame.height - frame.height) / 2;
      }
      zoomAt(this.camera, before, wheelScale(this.camera.scale, e.deltaY));
      this.camera.fitted = false;
      this.store.navEpoch++;
      this._publishViewportMetrics();
      this.paint();
    }, {passive: false});

    this.canvas.addEventListener('pointerdown', e => {
      this.root.focus();
      if (!this._displayFrame() || this.store.activity.pointerCapture) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      // Curtain / Split divider drag
      if (e.button === 0 && this.store.activeStepNodeId == null && ['CURTAIN', 'SPLIT'].includes(this._stageMode())) {
        const divX = rect.width * (this.store.layout.divider ?? 0.5);
        if (Math.abs(sx - divX) <= 10) {
          this.curtainDrag = true;
          this.store.activity.pointerCapture = true;
          this.canvas.setPointerCapture?.(e.pointerId);
          return;
        }
      }

      if (e.button === 0 && this.tool === 'select' && !this.store.externalPreview) {
        const {frame, cam, offsetX} = this._pointerSurface(sx);
        const img = this.store.activeImage();
        if (img && this._canMarkAt(sx) && this.selectedMarkId && this.store.layerVisibility.L1 && !this.store.inspectionCleanView) {
          const mark = this.store.getHumanMarks(img.id).find(m => m.id === this.selectedMarkId);
          const pt = this.screenToSource(sx, sy);
          const handle = mark && this._hitHandle(mark, pt, cam.scale);
          if (handle) {
            this._beginMarkDrag(mark, pt, e.pointerId, handle);
            return;
          }
        }
        const label = this._markAtBadge(sx, sy);
        if (label) {
          this._beginMarkDrag(label, this.screenToSource(sx, sy), e.pointerId);
          this.markDrag.aliasClick = true;
          return;
        }
        if (img && (frame === this.primaryFrame || this._stepMatchesOriginal())) {
          const hit = this._hitTestAgentShape(img.id, {
            x: (sx - offsetX - cam.x) / cam.scale,
            y: (sy - cam.y) / cam.scale,
          });
          if (hit) {
            this.selectedAgentShape = hit;
            this.selectedMarkId = null;
            this._syncTelemetryButtons();
            this._renderHud();
            this.paint();
            return;
          }
        }
      }

      // Panning (middle button or right-drag, or left-drag outside markable area)
      if (e.button === 1 || e.button === 2 || (e.button === 0 && !this._canMarkAt(sx))) {
        this.panDrag = {sx, sy, cx: this.camera.x, cy: this.camera.y};
        this.store.activity.pointerCapture = true;
        this.canvas.setPointerCapture?.(e.pointerId);
        return;
      }

      if (e.button !== 0) return;
      const pt = this.screenToSource(sx, sy);
      const clamped = this._clampSource(pt);
      if (this.tool !== 'select') {
        if (pt.x < 0 || pt.y < 0 || pt.x >= this.primaryFrame.width || pt.y >= this.primaryFrame.height) return;
        if (this.tool === 'point') {
          this._commitMark({kind: 'point', p: clamped}, e.shiftKey);
          return;
        }

        if (this.tool === 'circle' || this.tool === 'polygon' || this.tool === 'polyline') {
          this.draft ??= {kind: this.tool, vertices: [], cursor: null};
          const {vertices} = this.draft;
          if (this.tool === 'circle' && vertices.length) {
            if (vertices.length === 2) {
              const circle = circleThroughThreePoints(...vertices, clamped);
              if (circle) this._commitMark(circle, e.shiftKey);
              else this.store.emitChange('toast', {level:'info', text:'请把第三点选在远离前两点连线的圆弧上'});
              return;
            }
            if (distance(clamped, vertices[0]) <= 0.25) return;
          }
          if (this.tool === 'polygon' && vertices.length >= 3 && distance(clamped, vertices[0]) * this.camera.scale < 12) {
            this._commitPathDraft(e.shiftKey);
            return;
          }
          vertices.push(clamped);
          this.draft.cursor = null;
        } else {
          this.draft = {kind: this.tool, start: clamped, end: clamped, pointerId: e.pointerId};
          this.store.activity.pointerCapture = true;
          this.canvas.setPointerCapture?.(e.pointerId);
        }
        this.store.activity.geometryDraft = true;
        this.paint();
        return;
      }

      // Select a human mark or drag-pan when no Agent shape was hit.
      const img = this.store.activeImage();
      if (img) {
        const hitMark = this._hitTestHumanMark(img.id, pt);
        if (hitMark) {
          this._beginMarkDrag(hitMark, pt, e.pointerId);
          return;
        }
      }

      this.selectedMarkId = null;
      this.selectedAgentShape = null;
      this._syncTelemetryButtons();
      this._renderHud();
      this.panDrag = {sx, sy, cx: this.camera.x, cy: this.camera.y};
      this.store.activity.pointerCapture = true;
      this.canvas.setPointerCapture?.(e.pointerId);
      this.paint();
    });

    this.canvas.addEventListener('pointermove', e => {
      if (!this._displayFrame()) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.curtainDrag) {
        this.store.layout.divider = Math.max(0.05, Math.min(0.95, sx / Math.max(1, rect.width)));
        this.paint();
        return;
      }

      if (this.panDrag) {
        this.camera.x = this.panDrag.cx + (sx - this.panDrag.sx);
        this.camera.y = this.panDrag.cy + (sy - this.panDrag.sy);
        this.camera.fitted = false;
        this._publishViewportMetrics();
        this.paint();
        return;
      }

      const {frame, offsetX, cam} = this._pointerSurface(sx);
      const pt = {x: (sx - offsetX - cam.x) / cam.scale, y: (sy - cam.y) / cam.scale};
      this._updateCursorProbe(pt, frame);
      if (this.tool === 'select' && !this.markDrag) {
        this.canvas.style.cursor = this._markAtBadge(sx, sy) ? 'pointer' : 'default';
      }

      if (this.markDrag && this.markDrag.pointerId === e.pointerId) {
        this._updateMarkDrag(this.screenToSource(sx, sy));
        this.paint();
      } else if (this.draft && (this.draft.vertices || this.draft.pointerId === e.pointerId)) {
        const clamped = this._clampSource(this.screenToSource(sx, sy));
        if (this.draft.vertices) this.draft.cursor = clamped;
        else this.draft.end = clamped;
        this.paint();
      }
    });

    this.canvas.addEventListener('pointerup', e => {
      const drag = this.markDrag || (this.draft?.start && this.draft);
      if (drag && (e.button !== 0 || e.pointerId !== drag.pointerId)) return;
      const rect = this.canvas.getBoundingClientRect();
      const pt = this.screenToSource(e.clientX - rect.left, e.clientY - rect.top);
      const wasPanning = this.panDrag || this.curtainDrag;
      this.curtainDrag = false;
      this.panDrag = null;
      this.store.activity.pointerCapture = false;
      if (wasPanning || !drag) return;
      if (this.markDrag) {
        this._updateMarkDrag(pt);
        const {mark, geometry, aliasClick} = this.markDrag;
        this.markDrag = null;
        if (aliasClick) this._editSelected(mark, true);
        else if (geometry !== mark.geometry) this.store.moveHumanMark(mark.imageId, mark.id, geometry);
      } else {
        const geom = dragGeometry({...drag, end: this._clampSource(pt)});
        const size = geom.kind === 'rect' ? Math.min(geom.max.x - geom.min.x, geom.max.y - geom.min.y)
          : distance(...geom.ends);
        if (size >= 2) {
          this._commitMark(geom, e.shiftKey);
          return;
        }
        this._clearDrawing();
      }
      this.paint();
    });

    const cancelPointer = () => {
      if (!this.store.activity.pointerCapture) return;
      const wasDrawing = this.markDrag || this.draft?.start;
      this.curtainDrag = false;
      this.panDrag = null;
      this.store.activity.pointerCapture = false;
      if (wasDrawing) this._clearDrawing();
      this.paint();
    };
    this.canvas.addEventListener('pointercancel', cancelPointer);
    this.canvas.addEventListener('lostpointercapture', cancelPointer);

    this.canvas.addEventListener('dblclick', e => {
      if (e.button !== 0 || !this.draft?.vertices || this.draft.kind === 'circle') return;
      const {vertices} = this.draft;
      const rect = this.canvas.getBoundingClientRect();
      const pt = this.screenToSource(e.clientX - rect.left, e.clientY - rect.top);
      if (vertices.length >= 2 && distance(pt, vertices.at(-1)) * this.camera.scale <= 1 &&
          distance(vertices.at(-2), vertices.at(-1)) * this.camera.scale <= 3) {
        vertices.pop();
      }
      if (!this._commitPathDraft(e.shiftKey)) this.paint();
    });

    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
  }

  _hitHandle(mark, pt, scale) {
    let nearest = null, limit = 7 / scale;
    for (const handle of markHandles(mark.geometry, scale)) {
      const d = distance(pt, handle.p);
      if (d <= limit) { nearest = handle; limit = d; }
    }
    return nearest;
  }

  _markAtBadge(x, y) {
    if (!this.markBadges?.length || !this.store.layerVisibility.L1 ||
        this.store.inspectionCleanView || !this._canMarkAt(x)) return null;
    const hit = this.markBadges.findLast(b => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height);
    return hit?.mark.imageId === this.store.activeImage()?.id ? hit?.mark : null;
  }

  _beginMarkDrag(mark, start, pointerId, handle = null) {
    this.selectedMarkId = mark.id;
    this.selectedAgentShape = null;
    this.markDrag = {mark, start, geometry:mark.geometry, pointerId, handle};
    this.store.activity.pointerCapture = true;
    this.canvas.setPointerCapture?.(pointerId);
    this._syncTelemetryButtons();
    this._renderHud();
    this.paint();
  }

  _updateMarkDrag(pt) {
    const {mark, start, handle} = this.markDrag;
    let geometry = mark.geometry;
    if (distance(start, pt) * this.camera.scale >= 3) {
      this.markDrag.aliasClick = false;
      geometry = handle ? reshapeMark(geometry, handle, {
        x:handle.p.x + pt.x - start.x, y:handle.p.y + pt.y - start.y,
      }) : translateGeometry(geometry, start, pt);
    }
    if (isValidGeometry(geometry)) this.markDrag.geometry = geometry;
  }

  _commitPathDraft(keepTool) {
    const {kind, vertices} = this.draft;
    if (kind === 'circle') return false;
    const geometry = {kind, vertices: [...vertices]};
    if (!isValidGeometry(geometry)) return false;
    return this._commitMark(geometry, keepTool);
  }

  _commitMark(geometry, keepTool) {
    const img = this.store.activeImage();
    if (!img) return false;
    this._clearDrawing();
    this.setTool(keepTool ? this.tool : 'select');
    this._openMarkEditor(geometry, null, (next, label) => {
      const mark = this.store.addHumanMark(img.id, next, label);
      this.selectedMarkId = mark.id;
      this.selectedAgentShape = null;
      this._syncTelemetryButtons();
      this._renderHud();
      this.paint();
    });
    return true;
  }

  _openMarkEditor(geometry, mark, save, aliasOnly = false) {
    const project = this.store.project, imageId = this.store.activeImage()?.id;
    this.pendingMarkGeometry = mark ? null : geometry;
    this.store.activity.geometryDraft = true;
    this.paint();
    this.markEditor = openMarkEditor(this.root, {geometry, mark, aliasOnly, history:project.data.markAliases,
      onConfirm:(next,label) => {
        if (this.store.project === project && this.store.activeImage()?.id === imageId) save(next,label);
      },
      onClose:() => {
        this.markEditor = null;
        this.pendingMarkGeometry = null;
        this.store.activity.geometryDraft = false;
        this.root.focus({preventScroll:true});
        this.paint();
      },
    });
  }

  _editSelected(mark, aliasOnly = false) {
    this._openMarkEditor(mark.geometry, mark, (geometry,label) => {
      if (geometry !== mark.geometry || label !== mark.label) this.store.moveHumanMark(mark.imageId,mark.id,geometry,label);
    }, aliasOnly);
  }

  _updateCursorProbe(pt, frame) {
    this.cursorSource = pt;
    const ix = Math.floor(pt.x);
    const iy = Math.floor(pt.y);
    this.coordEl.textContent = `${ix}, ${iy} px`;
    this.pixelEl.textContent = pixelReading(this.pixelProbeCtx, frame, ix, iy);
  }

  _hitTestHumanMark(imageId, pt) {
    if (!this.store.layerVisibility.L1 || this.store.inspectionCleanView) return null;
    const marks = this.store.getHumanMarks(imageId);
    for (let i = marks.length - 1; i >= 0; i--) {
      if (hitsGeometry(marks[i].geometry, pt, this.camera.scale)) return marks[i];
    }
    return null;
  }

  _hitTestAgentShape(imageId, pt) {
    if (!this.store.layerVisibility.L2 || this.store.inspectionCleanView) return null;
    for (const {turn, visibility} of this.store.getVisibleAgentTurns(imageId)) {
      if (!visibility.interactive) continue;
      for (const shape of turn.shapes || []) {
        if (hitsGeometry(shape.geometry, pt, this.camera.scale)) return {turnId: turn.turnId, shape};
      }
    }
    return null;
  }

  _triggerRunCurrent() {
    if (this._runCurrentPending || this.store.busy || !this.store.activeImage()) return false;
    const invokeRun = this.onRunCurrent
      ? () => this.onRunCurrent()
      : () => this.store.runInspection('current').then(result => {
        if (result?.text) this.store.emitChange('toast', {level: result.ok ? 'info' : 'warn', text: result.text});
        return result;
      }).catch(error => {
        this.store.emitChange('toast', {level: 'error', text: `实算失败：${error?.message || error}`});
      });
    let pending;
    try {
      pending = invokeRun();
    } catch (error) {
      this.store.emitChange('toast', {level: 'error', text: `实算失败：${error?.message || error}`});
      return false;
    }
    if (pending && typeof pending.finally === 'function') {
      this._runCurrentPending = true;
      pending.finally(() => { this._runCurrentPending = false; });
    }
    return true;
  }

  /**
   * Keyboard handler ONLY invoked when STAGE owns focus (zero leakage into Ghostty PTY).
   */
  handleStageKeydown(e) {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      this.store.activity?.composition ||
      isEditableTarget(e.target) ||
      isInsideModalOrPopover(e.target)
    ) {
      return false;
    }
    const isSpace = (e.code === 'Space' || e.key === ' ') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (isSpace) {
      e.preventDefault();
      if (String(e.target?.tagName || '').toUpperCase() === 'BUTTON') {
        e.target.blur?.();
      }
      if (
        e.repeat ||
        this.store.externalPreview ||
        this.draft ||
        this.markDrag ||
        this.panDrag ||
        this.curtainDrag ||
        this.store.busy ||
        !this.store.activeImage()
      ) {
        return true;
      }
      this._triggerRunCurrent();
      return true;
    }
    if (this.store.externalPreview) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.store.clearExternalPreview();
        return true;
      }
      if (!['f', '0'].includes(e.key.toLowerCase()) || e.metaKey || e.ctrlKey || e.altKey) return false;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.store.redo();
        else this.store.undo();
        return true;
      }
      return false;
    }
    const k = e.key.toLowerCase();
    const tool = ANNOTATION_TOOLS.find(([, , , key]) => key === k);
    if (tool) {
      this.setTool(tool[0]);
      e.preventDefault();
      return true;
    }
    if (k === 'f') { this.fit(); e.preventDefault(); return true; }
    if (k === '0') { this.zoomActual(); e.preventDefault(); return true; }
    if (k === '1') { this.toggleLayer('L1'); e.preventDefault(); return true; }
    if (k === '2') { this.toggleLayer('L2'); e.preventDefault(); return true; }
    if (k === '3') { this.toggleLayer('L3'); e.preventDefault(); return true; }
    if (k === '4') { this.toggleLayer('L4'); e.preventDefault(); return true; }
    if (k === 'm' && this.issuePanel) {
      if (!e.repeat && !this.draft && !this.markDrag) this.issuePanel.toggle();
      e.preventDefault();
      return true;
    }
    if (k === 'q') { this.quoteSelectedOrImage(); e.preventDefault(); return true; }
    // Some input methods report the physical bracket key before resolving its punctuation.
    const unresolvedKey = !e.shiftKey && (k === 'process' || k === 'unidentified');
    if (k === '[' || k === '【' || (unresolvedKey && e.code === 'BracketLeft')) { this.store.stepImage(-1); e.preventDefault(); return true; }
    if (k === ']' || k === '】' || (unresolvedKey && e.code === 'BracketRight')) { this.store.stepImage(1); e.preventDefault(); return true; }
    if (e.key === '?' || (e.shiftKey && k === '/')) { this.toggleKeybar(); e.preventDefault(); return true; }
    if (k === 'w' && this.store.layout.mode === 'CURTAIN') {
      this.store.layout.divider = this.store.layout.divider > 0.6 ? 0.5 : 0.75;
      this.paint();
      e.preventDefault();
      return true;
    }
    if ((k === 'backspace' || k === 'delete') && this.draft?.vertices) {
      this.draft.vertices.pop();
      if (this.draft.vertices.length === 0) this._clearDrawing();
      this.paint();
      e.preventDefault();
      return true;
    }
    if ((k === 'backspace' || k === 'delete') && this.selectedMarkId) {
      const img = this.store.activeImage();
      if (img) {
        this.store.deleteHumanMark(img.id, this.selectedMarkId);
        this.selectedMarkId = null;
        this._syncTelemetryButtons();
        this._renderHud();
        this.paint();
      }
      e.preventDefault();
      return true;
    }
    if (k === 'escape') {
      if (this.draft || this.markDrag) {
        this._clearDrawing();
        this.paint();
        e.preventDefault();
        return true;
      }
      if (this.issuePanel?.expanded) {
        this.issuePanel.escape();
        e.preventDefault();
        return true;
      }
      if (this.store.exitComparison()) return true;
      if (this.selectedMarkId || this.selectedAgentShape) {
        this.selectedMarkId = null;
        this.selectedAgentShape = null;
        this._syncTelemetryButtons();
        this._renderHud();
        this.paint();
        return true;
      }
      if (!e.repeat && this.issuePanel?.escape()) {
        e.preventDefault();
        return true;
      }
      return false;
    }
    if (k === 'enter') {
      if (this.draft?.vertices) {
        this._commitPathDraft(e.shiftKey);
        e.preventDefault();
        return true;
      }
      if (this.issuePanel && this.store.issues?.data.draft.length && e.target?.tagName !== 'BUTTON') {
        if (!e.repeat) this.issuePanel.grouping();
        e.preventDefault();
        return true;
      }
      if (e.target?.tagName === 'BUTTON') return false;
      // Idle Enter on stage jumps seamlessly into Ghostty terminal
      this.onRequestFocusTerminal?.();
      e.preventDefault();
      return true;
    }
    return false;
  }

  handleStageKeyup() {}

  _renderHud() {
    this.overlayHud.replaceChildren();
    const preview = this.store.externalPreview;
    if (preview) {
      const pill = el('div', 'v2-hud-pill v2-step-hud v2-external-hud');
      const title = el('span', '', '对比图 · ' + preview.name);
      title.title = preview.name;
      const system = el('button', 'v2-hud-btn', '系统预览打开');
      system.type = 'button';
      system.onclick = () => this.store.openTerminalLink(preview.path, {external: true}).catch(err =>
        this.store.emitChange('toast', {level: 'error', text: '打开链接失败：' + (err?.message || err)}));
      const close = el('button', 'v2-hud-btn', 'Esc 返回画布');
      close.type = 'button';
      close.onclick = () => {
        this.store.clearExternalPreview();
        this.root.focus({preventScroll: true});
      };
      pill.append(title, system, close);
      this.overlayHud.append(pill);
      return;
    }
    const img = this.store.activeImage();

    const stepId = this.store.activeStepNodeId;
    const isBatchRunning = this.store.busy && this.store.runScope === 'dataset';
    if (isBatchRunning) {
      const progress = this.store.runProgress;
      const total = progress?.total ?? this.store.getEligibleInspectionImages().length;
      const processed = progress?.processed ?? 0;
      const pill = el('div', 'v2-hud-pill v2-step-hud v2-hud-run');
      pill.append(el('span', '', `连续运行中 · 正在检视原图 (${processed}/${total})`));
      const stopBtn = el('button', 'v2-hud-btn v2-hud-danger', '■ 停止');
      stopBtn.type = 'button';
      stopBtn.onclick = () => this.store.stopInspection();
      pill.append(stopBtn);
      this.overlayHud.append(pill);
    } else if (img && stepId != null && !this.stepFrame) {
      const step = this.store.getSchemeSteps().find(item => item.id === stepId);
      const view = this.store.getStepViewForImage(img.id, stepId);
      const vectors = this.store.layerVisibility.L3 && this.store.getAlgorithmOverlayForImage(img.id, stepId);
      const loadingDiag = this.store.busy && this.store.runScope === 'diagnostics';
      const message = loadingDiag ? '正在内存中按需绘制阶段拟合图…'
        : this.loadingStepFrame ? '正在读取阶段渲染图…'
        : vectors ? '当前显示实算矢量轮廓（未缓存阶段拟合图）'
        : view?.run ? '此步骤已有执行记录，阶段渲染图不可用'
        : view?.nodeState?.status === 'SKIPPED' ? '本图未执行此分支'
        : `当前图尚未生成「${step?.title || stepId}」阶段渲染图`;
      const pill = el('div', 'v2-hud-pill v2-step-hud');
      pill.append(el('span', '', message));
      if (!this.loadingStepFrame && !loadingDiag) {
        const run = el('button', 'v2-hud-btn', this.store.busy ? '实算中…' : vectors ? '▶ 内存绘制阶段拟合图' : '▶ 立即运行本图');
        run.type = 'button';
        run.disabled = this.store.busy;
        run.onclick = () => this.onRunStep?.(stepId);
        pill.append(run);
      }
      this.overlayHud.append(pill);
    } else if (!this.store.busy && img && (this.store.inspectionCleanView || this.store.batchRunSummary)) {
      const marksCount = this.store.getHumanMarks(img.id).length;
      const turnsCount = (this.store.agentTurns.get(img.id) || []).length;
      const lastAnnotated = this.store.getLastAnnotatedImage();
      const summary = this.store.batchRunSummary;
      const showReturn = lastAnnotated && lastAnnotated.id !== img.id;
      const showOverlayToggle = this.store.inspectionCleanView && (marksCount > 0 || turnsCount > 0);
      const showIssueJump = summary?.firstIssueImageId && summary.firstIssueImageId !== img.id;
      if (summary || showReturn || showOverlayToggle) {
        const pill = el('div', 'v2-hud-pill v2-step-hud v2-hud-run');
        const labelText = summary
          ? `${summary.cancelled ? '连续运行已中止' : '连续运行完成'} ${summary.processed}/${summary.total}` +
            `${summary.mismatched ? ` · ${summary.mismatched}不符` : ''}${summary.faults ? ` · ${summary.faults}故障` : ''}`
          : '原图实算视角（已暂隐草稿标注）';
        pill.append(el('span', '', labelText));
        if (showIssueJump) {
          const issueBtn = el('button', 'v2-hud-btn', '看首个不符');
          issueBtn.type = 'button';
          issueBtn.onclick = () => this.store.selectImage(summary.firstIssueImageId, {fromUser: true});
          pill.append(issueBtn);
        }
        if (showOverlayToggle) {
          const showMarks = el('button', 'v2-hud-btn', marksCount ? `叠加标注 (${marksCount})` : '叠加标注');
          showMarks.type = 'button';
          showMarks.onclick = () => this.store.setInspectionCleanView(false);
          pill.append(showMarks);
        }
        if (showReturn) {
          const shortName = lastAnnotated.name.length > 18 ? lastAnnotated.name.slice(0, 17) + '…' : lastAnnotated.name;
          const backBtn = el('button', 'v2-hud-btn v2-hud-amber', `↩ 回到标注图 · ${shortName}`);
          backBtn.type = 'button';
          backBtn.title = `返回最近标注的图像 ${lastAnnotated.name} 并恢复标注层显示`;
          backBtn.onclick = () => this.store.returnToAnnotatedImage();
          pill.append(backBtn);
        }
        if (summary) {
          const dismiss = el('button', 'v2-hud-btn', '×');
          dismiss.type = 'button';
          dismiss.title = '关闭提示';
          dismiss.onclick = () => {
            this.store.batchRunSummary = null;
            this._renderHud();
          };
          pill.append(dismiss);
        }
        this.overlayHud.append(pill);
      }
    }

    // Comparison exit pill (SPLIT / CURTAIN / BLEND)
    if (stepId == null && this.store.layout.mode !== 'IN_PLACE') {
      const modeLabel = this.store.layout.mode === 'SPLIT'
        ? `双栏对照${this.store.layout.syncCameras ? ' · 同步' : ' · 独立相机'}`
        : this.store.layout.mode === 'CURTAIN' ? '卷帘对照 (W)' : `掩膜融合 (${Math.round((this.store.layout.opacity ?? 0.45) * 100)}%)`;
      const pill = el('div', 'v2-hud-pill');
      pill.append(el('span', '', modeLabel));
      const close = el('button', 'v2-hud-btn', 'Esc 退出');
      close.type = 'button';
      close.onclick = () => this.store.exitComparison();
      pill.append(close);
      this.overlayHud.append(pill);
    }

    const selected = img && this.store.getHumanMarks(img.id).find(m => m.id === this.selectedMarkId);
    if (selected && this.store.layerVisibility.L1 && !this.store.inspectionCleanView) {
      const pill = el('div', 'v2-hud-pill');
      const edit = el('button', 'v2-hud-btn', '编辑标注');
      edit.type = 'button';
      edit.title = '修改别名、坐标和尺寸';
      edit.onclick = () => this._editSelected(selected);
      const label = el('button', 'v2-hud-btn', '#' + selected.number + (selected.label ? ' ' + selected.label : ''));
      label.type = 'button';
      label.title = '修改别名';
      label.onclick = () => this._editSelected(selected, true);
      pill.append(label, edit);
      this.overlayHud.append(pill);
    }

    // Selected Agent L2 shape -> 1-click Adopt to L1 (non-destructive promotion)
    if (this.selectedAgentShape && img) {
      const pill = el('div', 'v2-hud-pill v2-hud-agent');
      pill.append(el('span', '', `Agent 叠层 ${this.selectedAgentShape.shape.label} (${this.selectedAgentShape.turnId})`));
      const adopt = el('button', 'v2-hud-btn', '采纳为人工标注');
      adopt.type = 'button';
      adopt.onclick = () => {
        const m = this.store.adoptAgentShapeToL1(img.id, this.selectedAgentShape.shape);
        this.selectedAgentShape = null;
        this.selectedMarkId = m?.id || null;
        this._syncTelemetryButtons();
        this._renderHud();
        this.paint();
      };
      const quote = el('button', 'v2-hud-btn', '引用');
      quote.type = 'button';
      quote.onclick = () => this.onQuoteToken?.(`[roi:${img.name}#${this.selectedAgentShape.shape.id}]`);
      pill.append(adopt, quote);
      this.overlayHud.append(pill);
    }

    // Offscreen directional locator chip (Rule 7)
    if (this.store.accessory?.kind === 'LOCATOR') {
      const edge = this.store.accessory.edge || 'right';
      const arrow = {left: '←', right: '→', top: '↑', bottom: '↓'}[edge] || '↗';
      const loc = el('button', `v2-locator v2-locator-${edge}`, `${arrow} 视野外新标注 · 聚焦`);
      loc.type = 'button';
      loc.onclick = () => {
        this.focusSourceBounds(this.store.accessory.targetBounds);
        this.store.accessory = {kind: 'NONE'};
        this._renderHud();
      };
      this.overlayHud.append(loc);
    }
  }

  _renderFilmstrip() {
    const imgs = this.store.project.data?.images || [];
    const filterIds = this.store.layout.contactIds;
    const shown = filterIds?.length ? imgs.filter(i => filterIds.includes(i.id)) : imgs;
    this.filmstrip.hidden = !this.filmstripVisible || !shown.length;
    if (this.filmstrip.hidden) return;
    this.filmstrip.replaceChildren();
    const activeId = this.store.activeImage()?.id;

    if (filterIds?.length) {
      const tag = el('button', 'v2-strip-filter', `已过滤 ${shown.length} 张 · ×`);
      tag.type = 'button';
      tag.onclick = () => {
        this.store.layout.contactIds = null;
        this._renderFilmstrip();
      };
      this.filmstrip.append(tag);
    }

    for (const item of shown) {
      const btn = el('button', 'v2-strip-item');
      btn.type = 'button';
      btn.classList.toggle('is-active', item.id === activeId);
      btn.title = item.name;
      const marks = this.store.getHumanMarks(item.id).length;
      const turns = (this.store.agentTurns.get(item.id) || []).length;
      btn.append(el('span', 'v2-strip-name', item.name));
      if (marks || turns) {
        btn.append(el('span', 'v2-strip-meta', `${marks ? `#${marks}` : ''}${marks && turns ? ' ' : ''}${turns ? `a${turns}` : ''}`));
      }
      btn.onclick = () => this.store.selectImage(item.id, {fromUser: true});
      this.filmstrip.append(btn);
    }
  }

  paint() {
    const ctx = this.ctx;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = this.canvas.width / dpr;
    const h = this.canvas.height / dpr;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = COLOR.bg;
    ctx.fillRect(0, 0, w, h);

    if (!this._displayFrame()?.bitmap) {
      ctx.restore();
      return;
    }
    if (this.externalFrame?.bitmap) {
      this._paintSingleSurface(ctx, this.externalFrame.bitmap, this.camera, 0, null, false);
      ctx.restore();
      return;
    }

    const mode = this._stageMode();
    const img = this.store.activeImage();
    const stepSplit = this._stepSplit();
    if (this.stepFrame && !stepSplit) {
      this._paintSingleSurface(ctx, this.stepFrame.bitmap, this.camera, 0, this._stepMatchesOriginal() ? img?.id : null, true, true);
    } else if (mode === 'SPLIT') {
      const lbox = this._paneBox('left');
      const rbox = this._paneBox('right');
      // Left pane
      ctx.save();
      ctx.beginPath();
      ctx.rect(lbox.x, lbox.y, lbox.w, lbox.h);
      ctx.clip();
      this._paintSingleSurface(ctx, this.primaryFrame.bitmap, this.camera, 0, img?.id, true);
      ctx.restore();

      // Divider
      ctx.fillStyle = '#334155';
      ctx.fillRect(lbox.w, 0, 1, h);

      // Right pane
      ctx.save();
      ctx.beginPath();
      ctx.rect(rbox.x, rbox.y, rbox.w, rbox.h);
      ctx.clip();
      if (stepSplit) {
        this._paintSingleSurface(ctx, this.stepFrame.bitmap, this._stepCamera(), rbox.x,
          this._stepMatchesOriginal() ? img?.id : null, false, true);
      } else if (this.rightFrame?.bitmap) {
        const rCam = this.store.layout.syncCameras ? this.camera : this.rightCamera;
        this._paintSingleSurface(ctx, this.rightFrame.bitmap, rCam, rbox.x, this.store.layout.rightImageId, false);
      }
      ctx.restore();
      if (stepSplit) {
        this._paintBadge(ctx, '原图', 10, 10, '#94a3b8');
        this._paintBadge(ctx, '步骤渲染图', rbox.x + 10, 10, '#94a3b8');
      }
    } else {
      // L0 base + L4 BLEND/CURTAIN + L3 + L2 + L1
      this._paintSingleSurface(ctx, this.primaryFrame.bitmap, this.camera, 0, img?.id, true);
    }

    if (mode !== 'SPLIT' && (this.store.activeStepNodeId == null || this._stepMatchesOriginal()) &&
        this.store.accessory?.kind === 'LOUPE') {
      this._paintPipLoupe(ctx, w, h, this.store.accessory);
    }

    ctx.restore();
  }

  _paintSingleSurface(ctx, bitmap, cam, offsetX, imageId, isPrimary, stepRaster = false) {
    if (isPrimary) this.markBadges = [];
    ctx.imageSmoothingEnabled = cam.scale < 4;
    const dx = offsetX + cam.x;
    const dy = cam.y;
    const dw = bitmap.width * cam.scale;
    const dh = bitmap.height * cam.scale;

    // L0: Immutable Base Raster
    ctx.drawImage(bitmap, dx, dy, dw, dh);

    // L4: Derived Raster (BLEND or CURTAIN)
    if (isPrimary && this.store.activeStepNodeId == null && this.store.layerVisibility.L4 && this.rasterBitmap) {
      if (this.store.layout.mode === 'BLEND') {
        ctx.save();
        ctx.globalAlpha = this.store.layout.opacity ?? 0.45;
        ctx.imageSmoothingEnabled = this.store.layout.sampling !== 'nearest';
        ctx.drawImage(this.rasterBitmap, dx, dy, dw, dh);
        ctx.restore();
      } else if (this.store.layout.mode === 'CURTAIN') {
        const w = this.canvas.clientWidth || 1;
        const h = this.canvas.clientHeight || 1;
        const splitX = Math.round(w * (this.store.layout.divider ?? 0.5));
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, 0, w - splitX, h);
        ctx.clip();
        ctx.drawImage(this.rasterBitmap, dx, dy, dw, dh);
        ctx.restore();
        ctx.save();
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(splitX, 0, 1, h);
        ctx.restore();
      }
    }

    if (!imageId) return;

    // L3: Deterministic Algorithm vector_overlay
    if (!stepRaster && this.store.layerVisibility.L3) {
      const algo = this.store.getAlgorithmOverlayForImage(imageId, this.store.activeStepNodeId);
      if (algo?.overlay) {
        this._paintAlgorithmOverlay(ctx, algo.overlay, cam, offsetX);
      }
    }

    // L2: Agent Turn Overlays (with 100% active / 20% prev ghost / archived)
    if (this.store.layerVisibility.L2 && !this.store.inspectionCleanView) {
      this._paintAgentOverlays(ctx, imageId, cam, offsetX);
    }

    // L1: Human Ground-Truth Marks (Amber solid hairline + #n badge)
    if (this.store.layerVisibility.L1 && !this.store.inspectionCleanView) {
      const marks = this.store.getHumanMarks(imageId);
      for (const mark of marks) {
        const selected = this.selectedMarkId === mark.id;
        const hovered = this.hoverHighlight?.kind === 'roi' && this.hoverHighlight?.number === mark.number;
        const geometry = isPrimary && this.markDrag?.mark.id === mark.id ? this.markDrag.geometry : mark.geometry;
        const badge = this._paintGeometry(ctx, geometry, cam, offsetX, {
          stroke: COLOR.l1Stroke,
          fill: selected || hovered ? 'rgba(234, 179, 8, 0.20)' : COLOR.l1Fill,
          dashed: false,
          lineWidth: selected || hovered ? 2.2 : 1.35,
          badge: '#' + mark.number + (mark.label ? ' ' + mark.label : ''),
          badgeBg: '#eab308',
          badgeFg: '#090b0e',
        });
        if (isPrimary && badge) this.markBadges.push({mark, ...badge});
      }
    }

    if (isPrimary && this.tool === 'select' && this.store.layerVisibility.L1 && !this.store.inspectionCleanView && this.selectedMarkId) {
      const mark = this.store.getHumanMarks(imageId).find(m => m.id === this.selectedMarkId);
      if (mark) this._paintHandles(ctx, this.markDrag?.geometry || mark.geometry, cam, offsetX);
    }
    if (isPrimary && this.pendingMarkGeometry) {
      this._paintGeometry(ctx, this.pendingMarkGeometry, cam, offsetX, {stroke:COLOR.l1Stroke, fill:COLOR.l1Fill});
    }

    // Active drawing draft
    if (isPrimary && this.draft) {
      const {kind, vertices, cursor} = this.draft;
      const style = {stroke:'#facc15', fill:'rgba(250, 204, 21, 0.12)', lineWidth:1.5, draft:true, cursor};
      if (kind === 'circle') {
        const preview = vertices.length === 2 && cursor && circleThroughThreePoints(...vertices, cursor);
        if (preview) this._paintGeometry(ctx, preview, cam, offsetX, {...style, radiusEnd:cursor});
        for (const [i, p] of vertices.entries()) {
          const badge = i === vertices.length - 1 ? `点选第 ${i + 2} 个圆周点` : '';
          this._paintGeometry(ctx, {kind:'point', p}, cam, offsetX, {...style, badge});
        }
      } else {
        const geom = vertices ? {kind, vertices} : dragGeometry(this.draft);
        this._paintGeometry(ctx, geom, cam, offsetX, style);
      }
    }
  }

  _paintAgentOverlays(ctx, imageId, cam, offsetX, loupe = false) {
    for (const {turn, visibility} of this.store.getVisibleAgentTurns(imageId)) {
      if (visibility.opacity <= 0 || (loupe && visibility.state !== 'ACTIVE')) continue;
      ctx.save();
      ctx.globalAlpha = visibility.opacity;
      for (const shape of turn.shapes || []) {
        const selected = this.selectedAgentShape?.shape?.id === shape.id && this.selectedAgentShape?.turnId === turn.turnId;
        this._paintGeometry(ctx, shape.geometry, cam, offsetX, {
          stroke: COLOR.l2Stroke,
          fill: COLOR.l2Fill,
          casing: 'rgba(9, 11, 14, 0.90)',
          dashed: true,
          lineWidth: selected ? 2.6 : 2.0,
          badge: !loupe && visibility.showLabels ? shape.label || shape.id : null,
          badgeBg: '#831843',
          badgeFg: '#fdf2f8',
        });
      }
      ctx.restore();
    }
  }

  _paintHandles(ctx, geometry, cam, offsetX) {
    const grips = markHandles(geometry, cam.scale);
    const screen = p => this.sourceToScreen(p.x,p.y,cam,offsetX);
    ctx.save();
    ctx.strokeStyle = '#facc15';
    ctx.fillStyle = '#18222d';
    ctx.lineWidth = 1.5;
    for (const grip of grips) {
      const {x,y} = screen(grip.p);
      ctx.beginPath();
      if (grip.rotate) {
        const top = screen(grips[1].p);
        ctx.moveTo(top.x,top.y); ctx.lineTo(x,y); ctx.stroke();
        ctx.beginPath(); ctx.arc(x,y,4.5,0,2*Math.PI);
      } else {
        ctx.rect(x-3.5,y-3.5,7,7);
      }
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  _paintGeometry(ctx, g, cam, offsetX, style) {
    if (!g) return;
    ctx.save();
    ctx.fillStyle = style.fill || 'transparent';
    const lineWidth = style.lineWidth || 1.25;
    const casing = style.casing || (g.kind === 'point' ? 'rgba(9, 11, 14, 0.90)' : null);
    const stroke = () => {
      if (casing) {
        ctx.setLineDash([]);
        ctx.strokeStyle = casing;
        ctx.lineWidth = lineWidth + 2;
        ctx.stroke();
      }
      ctx.setLineDash(style.dashed ? [5, 4] : []);
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };
    const toScreen = ({x, y}) => this.sourceToScreen(x, y, cam, offsetX);
    const dot = (p, radius, color) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
    };
    const crosshair = (p, arm) => {
      ctx.beginPath();
      ctx.moveTo(p.x - arm, p.y); ctx.lineTo(p.x + arm, p.y);
      ctx.moveTo(p.x, p.y - arm); ctx.lineTo(p.x, p.y + arm);
      stroke();
    };

    let anchorPt = null;
    let endpoints = null;
    let badge = style.badge;
    if (g.kind === 'rect' && g.min && g.max) {
      const [p0,...corners] = rectCorners(g).map(toScreen);
      ctx.beginPath();
      ctx.moveTo(p0.x,p0.y);
      for (const p of corners) ctx.lineTo(p.x,p.y);
      ctx.closePath();
      ctx.fill();
      stroke();
      anchorPt = p0;
    } else if ((g.kind === 'arrow' || g.kind === 'line' || g.kind === 'measure') && g.ends?.length === 2) {
      const [p0, p1] = g.ends.map(toScreen);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      stroke();
      if (g.kind === 'arrow') {
        const angle = Math.atan2(p1.y-p0.y,p1.x-p0.x);
        const head = Math.min(14,distance(p0,p1)*0.55);
        ctx.beginPath();
        ctx.moveTo(p1.x,p1.y);
        for (const delta of [-0.46,0.46]) ctx.lineTo(p1.x-head*Math.cos(angle+delta),p1.y-head*Math.sin(angle+delta));
        ctx.closePath(); ctx.fillStyle = style.stroke; ctx.fill();
      }
      endpoints = [p0, p1];
      anchorPt = {x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2};
      if (style.draft || (!badge && !style.casing && g.kind === 'measure')) {
        const [a, b] = g.ends;
        badge = `${distance(a, b).toFixed(1)} px`;
        if (style.draft) badge += ` · ${(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI).toFixed(1)}°`;
      }
    } else if ((g.kind === 'polygon' || g.kind === 'polyline') && g.vertices?.length) {
      const vertices = style.cursor ? [...g.vertices, style.cursor] : g.vertices;
      const path = vertices.map(toScreen);
      ctx.beginPath();
      path.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      if (g.kind === 'polygon' && path.length >= 3) {
        ctx.closePath();
        ctx.fill();
      }
      stroke();
      if (g.kind === 'polyline') {
        for (const p of path.slice(0, g.vertices.length)) {
          if (style.casing) dot(p, 3, style.casing);
          dot(p, 2, style.stroke);
        }
        anchorPt = path[Math.floor(g.vertices.length / 2)];
        if (style.draft) {
          const length = vertices.reduce((total, p, i) => i === 0 ? total : total + distance(vertices[i - 1], p), 0);
          badge = `${length.toFixed(1)} px`;
        }
      } else {
        anchorPt = path[0];
      }
    } else if (g.kind === 'circle' && g.center && Number.isFinite(g.r) && g.r >= 0) {
      const center = toScreen(g.center);
      const radius = g.r * cam.scale;
      ctx.beginPath();
      ctx.arc(center.x, center.y, radius, 0, 2 * Math.PI);
      ctx.fill();
      stroke();
      crosshair(center, 2.5);
      anchorPt = {x: center.x, y: center.y - radius};
      if (style.radiusEnd) {
        const end = toScreen(style.radiusEnd);
        ctx.beginPath();
        ctx.moveTo(center.x, center.y);
        ctx.lineTo(end.x, end.y);
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        badge = `R ${g.r.toFixed(1)} px`;
      }
    } else if (g.kind === 'point' && g.p) {
      const p = toScreen(g.p);
      crosshair(p, 8);
      dot(p, 3.5, casing);
      dot(p, 2.5, style.stroke);
      anchorPt = p;
    }

    if (style.casing && endpoints) {
      for (const p of endpoints) {
        dot(p, 2.5, style.casing);
        dot(p, 1.5, style.stroke);
      }
    }

    let badgeBounds;
    if (badge && anchorPt) {
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(badge).width;
      const bw = tw + 10;
      const bh = 16;
      const bx = anchorPt.x;
      const by = Math.max(2, anchorPt.y - bh - 2);
      ctx.fillStyle = style.badgeBg || '#1e293b';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = style.badgeFg || '#f8fafc';
      ctx.fillText(badge, bx + 5, by + 12);
      badgeBounds = {x:bx, y:by, width:bw, height:bh};
    }
    ctx.restore();
    return badgeBounds;
  }

  _paintBadge(ctx, label, x, y, color) {
    ctx.save();
    ctx.font = '11px "SF Mono", Menlo, monospace';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0d0f13';
    ctx.fillRect(x, y, ctx.measureText(label).width + 10, 17);
    ctx.fillStyle = color;
    ctx.fillText(label, x + 5, y + 3);
    ctx.restore();
  }

  _paintAlgorithmOverlay(ctx, overlay, cam, offsetX) {
    if (overlay.kind === 'structured') {
      paintStructuredOverlay(ctx, overlay, ({x, y}) => this.sourceToScreen(x, y, cam, offsetX),
        (label, x, y, color) => this._paintBadge(ctx, label, x, y, color));
      return;
    }
    const items = overlay.shapes || overlay.primitives || overlay.elements || [
      ...(overlay.rects || []).map(item => ({...item, type: 'rect'})),
      ...(overlay.polygons || []).map(item => ({...item, type: item.closed === false ? 'polyline' : 'polygon'})),
      ...(overlay.lines || []).map(item => ({...item, type: 'line'})),
      ...(overlay.circles || []).map(item => ({...item, type: 'circle'})),
      ...(overlay.points || []).map(item => ({...item, type: 'point'})),
      ...(overlay.labels || []).map(item => ({...item, type: 'label'})),
    ];
    for (const item of items) {
      const color = item.color || (item.status === 'NG' || item.status === 'FAIL' ? COLOR.l3Fail : COLOR.l3Pass);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = item.strokeWidth || 1.25;
      if (item.dashed) ctx.setLineDash([5, 4]);
      if (item.type === 'rect' || item.kind === 'rect') {
        const x = item.x ?? item.min?.x ?? 0;
        const y = item.y ?? item.min?.y ?? 0;
        const w = item.width ?? ((item.max?.x ?? 0) - x);
        const h = item.height ?? ((item.max?.y ?? 0) - y);
        const p0 = this.sourceToScreen(x, y, cam, offsetX);
        ctx.strokeRect(p0.x, p0.y, w * cam.scale, h * cam.scale);
        if (item.label) this._paintBadge(ctx, item.label, p0.x, Math.max(2, p0.y - 19), color);
      } else if ((item.type === 'polyline' || item.type === 'polygon' || item.type === 'contour') && Array.isArray(item.points)) {
        ctx.beginPath();
        item.points.forEach((pt, i) => {
          const px = Array.isArray(pt) ? pt[0] : pt.x;
          const py = Array.isArray(pt) ? pt[1] : pt.y;
          const s = this.sourceToScreen(px, py, cam, offsetX);
          if (i === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        if (item.type !== 'polyline') ctx.closePath();
        ctx.stroke();
      } else if (item.type === 'line' && item.x1 != null) {
        const p0 = this.sourceToScreen(item.x1, item.y1, cam, offsetX);
        const p1 = this.sourceToScreen(item.x2, item.y2, cam, offsetX);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      if (item.type === 'circle' || item.type === 'point') {
        const p = this.sourceToScreen(item.cx ?? item.x, item.cy ?? item.y, cam, offsetX);
        ctx.beginPath();
        ctx.arc(p.x, p.y, (item.r || 3) * cam.scale, 0, 2 * Math.PI);
        if (item.type === 'point') {
          ctx.fillStyle = color;
          ctx.fill();
        } else {
          ctx.stroke();
        }
      } else if (item.type === 'label' && item.text) {
        const p = this.sourceToScreen(item.x, item.y, cam, offsetX);
        this._paintBadge(ctx, item.text, p.x, p.y, color);
      }
      ctx.restore();
    }
  }

  _paintPipLoupe(ctx, paneW, paneH, loupe) {
    const size = loupe.sizePx || 160;
    const pad = 14;
    const pos = {
      TR: {x: paneW - size - pad, y: pad},
      TL: {x: pad, y: pad},
      BR: {x: paneW - size - pad, y: paneH - size - pad},
      BL: {x: pad, y: paneH - size - pad},
    }[loupe.corner || 'TR'];
    const b = loupe.targetBounds;
    const activeFrame = this.stepFrame && this._stepMatchesOriginal() ? this.stepFrame : this.primaryFrame;
    if (!b || !activeFrame?.bitmap) return;

    const scale = Math.max(1, loupe.magnification || 4);
    const srcSpan = size / scale;
    const sx = Math.max(0, Math.min(activeFrame.width - srcSpan, b.cx - srcSpan / 2));
    const sy = Math.max(0, Math.min(activeFrame.height - srcSpan, b.cy - srcSpan / 2));

    ctx.save();
    ctx.fillStyle = '#090b0e';
    ctx.fillRect(pos.x, pos.y, size, size);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(activeFrame.bitmap, sx, sy, srcSpan, srcSpan, pos.x, pos.y, size, size);
    const imageId = this.store.activeImage()?.id;
    if (imageId && this.store.layerVisibility.L2 && !this.store.inspectionCleanView) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(pos.x, pos.y, size, size);
      ctx.clip();
      this._paintAgentOverlays(ctx, imageId, {scale, x: pos.x - sx * scale, y: pos.y - sy * scale}, 0, true);
      ctx.restore();
    }
    ctx.strokeStyle = COLOR.l2Stroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(pos.x + 0.5, pos.y + 0.5, size - 1, size - 1);
    ctx.fillStyle = 'rgba(9,11,14,0.78)';
    ctx.fillRect(pos.x + 1, pos.y + 1, 76, 16);
    ctx.fillStyle = '#fdf2f8';
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.fillText(`PiP ${scale.toFixed(1)}×`, pos.x + 6, pos.y + 12);
    ctx.restore();
  }

  destroy() {
    this.mediaRevision++;
    this._resizeObserver?.disconnect();
  }
}
