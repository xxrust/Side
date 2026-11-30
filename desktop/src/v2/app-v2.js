/**
 * AgentCV v2 Workbench Entry Point — Spatial Optical Companion for Ghostty CLI.
 *
 * Zero left rail. Zero top ontology pill strip. Zero CRUD buttons. Zero mascots.
 * Default layout: 28px hairline header + 66% Full-Bleed Vision Stage + 34% Real Ghostty VT Pane.
 */

import {invoke, isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {projectSchemeStatus} from '../purpose-project-status.js';
import {SessionStore} from './session-store.js';
import {VisionStage} from './vision-stage.js';
import {GhosttyPane} from './ghostty-pane.js';
import {ProjectionHost, CommandPalette} from './projections.js';
import './v2.css';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

async function boot() {
  const store = new SessionStore();
  const root = document.getElementById('app-v2');
  root.replaceChildren();

  // ── 1. Ultra-thin 28px Hairline Header (Management by Exception: ZERO CRUD buttons) ──
  const header = el('header', 'v2-header');
  const crumbEl = el('div', 'v2-crumb');
  const stepBtn = el('button', 'v2-step-pill', '无方案 · ⌘G');
  stepBtn.type = 'button';
  stepBtn.title = '展开全屏方案流程图 (⌘G)';
  stepBtn.onclick = () => store.setProjection(store.projection === 'graph' ? 'stage' : 'graph');

  const rightBar = el('div', 'v2-head-right');
  const excBtn = el('button', 'v2-exc-pill');
  excBtn.type = 'button';
  excBtn.hidden = true; // Settled ontology contributes ZERO pixels!
  excBtn.title = '查看项目本体未决项 (⌘O)';
  excBtn.onclick = () => store.setProjection(store.projection === 'ontology' ? 'stage' : 'ontology');

  const cmdBtn = el('button', 'v2-cmd-pill', '⌘K');
  cmdBtn.type = 'button';
  cmdBtn.title = '命令板 (/open, /new-project, /save, /run, /graph, /ontology)';
  rightBar.append(excBtn, cmdBtn);
  header.append(crumbEl, stepBtn, rightBar);

  // ── 2. Main Split Body (Vision Stage 66% + Resizer + Ghostty Pane 34%) ──
  const body = el('main', 'v2-body');
  let splitOrientation = 'right'; // 'right' | 'bottom'
  let splitRatio = 0.66;
  let terminalHidden = false;

  let ghosttyPane;
  const stage = new VisionStage({
    store,
    onQuoteToken: token => ghosttyPane.injectToken(token),
    onRequestFocusTerminal: () => {
      if (terminalHidden) toggleTerminalVisibility(false);
      ghosttyPane.focus();
    },
  });

  const projections = new ProjectionHost({
    store,
    onQuoteToken: token => ghosttyPane.injectToken(token),
  });

  const stageSlot = el('div', 'v2-stage-slot');
  stageSlot.append(stage.root, projections.root);

  const resizer = el('div', 'v2-resizer');
  resizer.title = '拖动调整视觉舞台与 Ghostty 终端比例';

  ghosttyPane = new GhosttyPane({
    store,
    onHoverToken: tok => {
      if (!tok) {
        stage.setHoverHighlight(null);
        return;
      }
      if (tok.kind === 'roi') {
        const hash = String(tok.operands[0] || '').split('#')[1];
        stage.setHoverHighlight({kind: 'roi', number: Number(hash)});
      } else {
        stage.setHoverHighlight(tok);
      }
    },
    onFlipSplit: () => {
      splitOrientation = splitOrientation === 'right' ? 'bottom' : 'right';
      applySplitLayout();
    },
    onReturnToStage: () => stage.root.focus(),
  });

  const palette = new CommandPalette({
    store,
    onRunTerminalCommand: line => {
      if (terminalHidden) toggleTerminalVisibility(false);
      return ghosttyPane.sendTerminalCommand(line);
    },
    onFocusTerminal: () => {
      if (terminalHidden) toggleTerminalVisibility(false);
      ghosttyPane.focus();
    },
    onOpenExternalGhostty: () => ghosttyPane.openExternalGhostty(),
    onToggleFilmstrip: () => stage.toggleFilmstrip(),
  });
  cmdBtn.onclick = () => palette.open();

  // Hidden browser file input for non-Tauri `/open`
  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = '.json,image/*';
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.onchange = async () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = '';
    const jsonFile = files.find(f => f.name.endsWith('.json'));
    if (jsonFile) {
      const parsed = JSON.parse(await jsonFile.text());
      await store._applyLoadedProject(parsed, jsonFile.name);
    } else if (files.length) {
      await store.importLocalFiles(files);
    }
  };
  store.addEventListener('request-browser-file-open', () => fileInput.click());

  // Subtle toast line (auto-dismiss)
  const toastEl = el('div', 'v2-toast');
  toastEl.hidden = true;
  let toastTimer = null;
  store.addEventListener('toast', e => {
    const {text, level = 'info'} = e.detail || {};
    if (!text) return;
    toastEl.textContent = text;
    toastEl.dataset.level = level;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3400);
  });

  body.append(stageSlot, resizer, ghosttyPane.root);
  root.append(header, body, palette.backdrop, toastEl, fileInput);

  function applySplitLayout() {
    body.classList.toggle('is-bottom-split', splitOrientation === 'bottom');
    ghosttyPane.root.hidden = terminalHidden;
    resizer.hidden = terminalHidden;
    if (terminalHidden) {
      stageSlot.style.flex = '1 1 auto';
      ghosttyPane.root.style.flex = '';
    } else {
      const pct = Math.round(splitRatio * 1000) / 10;
      stageSlot.style.flex = `0 0 ${pct}%`;
      ghosttyPane.root.style.flex = '1 1 0%';
    }
    requestAnimationFrame(() => {
      stage.resizeAndPaint();
      try { ghosttyPane.fitAddon?.fit(); } catch { /* ignore */ }
    });
  }

  function toggleTerminalVisibility(forceHide) {
    terminalHidden = typeof forceHide === 'boolean' ? forceHide : !terminalHidden;
    applySplitLayout();
  }

  // Split resizer pointer drag
  resizer.addEventListener('pointerdown', e => {
    e.preventDefault();
    const rect = body.getBoundingClientRect();
    const onMove = ev => {
      const raw = splitOrientation === 'right'
        ? (ev.clientX - rect.left) / Math.max(1, rect.width)
        : (ev.clientY - rect.top) / Math.max(1, rect.height);
      splitRatio = Math.max(0.32, Math.min(0.82, raw));
      applySplitLayout();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  // Update 28px hairline header whenever project/image/status changes
  function renderHeader() {
    const img = store.activeImage();
    const imgs = store.project.data?.images || [];
    const idx = img ? imgs.findIndex(i => i.id === img.id) + 1 : 0;
    const dirtyMark = store.project.dirty ? ' ·' : '';
    crumbEl.textContent = img
      ? `${store.projectTitle}${dirtyMark}  /  ${img.name}  (${idx}/${imgs.length})`
      : `${store.projectTitle}${dirtyMark}`;

    const st = projectSchemeStatus(store.project);
    const node = store.project.purposeScheme?.operatorGraph?.nodes?.at(-1);
    const exec = st.dataset?.execution;
    const stepText = node
      ? `${node.title || node.id}${exec ? ` · ${exec.processed}/${exec.total}` : ''} · ⌘G`
      : '方案流程 · ⌘G';
    stepBtn.textContent = store.busy ? '实算执行中…' : stepText;
    stepBtn.classList.toggle('is-active', store.projection === 'graph');

    // Management by Exception: settled ontology = ZERO pixels!
    const ex = store.ontologyExceptions();
    excBtn.hidden = ex.total === 0;
    if (ex.total > 0) {
      const parts = [];
      if (ex.conflict) parts.push(`${ex.conflict} 冲突`);
      if (ex.unsettled) parts.push(`${ex.unsettled} 待决`);
      if (ex.unverified) parts.push(`${ex.unverified} 未验`);
      excBtn.textContent = `${parts.join(' · ')} ⌘O`;
      excBtn.classList.toggle('is-conflict', ex.conflict > 0);
    }
  }

  store.addEventListener('change', renderHeader);
  renderHeader();
  applySplitLayout();

  // ── 3. Exclusive Keyboard Focus State Machine (Zero Shortcut Leakage into Ghostty PTY) ──
  window.addEventListener('compositionstart', () => { store.activity.composition = true; });
  window.addEventListener('compositionend', () => { store.activity.composition = false; });
  window.addEventListener('blur', () => { store.activity.windowActive = false; });
  window.addEventListener('focus', () => { store.activity.windowActive = true; });

  window.addEventListener('keydown', e => {
    if (store.activity.composition || e.isComposing) return;
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
    const inGhostty = ghosttyPane.containsFocus();
    // Preserve Unix/readline Ctrl+K/B/J/G/O inside real Ghostty PTY on macOS; use ⌘ for workbench accelerators.
    const meta = (isMac && inGhostty) ? e.metaKey : (e.metaKey || e.ctrlKey);
    const key = e.key.toLowerCase();

    if (meta && key === 'k') {
      e.preventDefault();
      if (palette.isOpen()) palette.close();
      else palette.open();
      return;
    }
    if (meta && key === 'g') {
      e.preventDefault();
      store.setProjection(store.projection === 'graph' ? 'stage' : 'graph');
      return;
    }
    if (meta && key === 'o') {
      e.preventDefault();
      store.setProjection(store.projection === 'ontology' ? 'stage' : 'ontology');
      return;
    }
    if (meta && key === 'b') {
      e.preventDefault();
      stage.toggleFilmstrip();
      return;
    }
    if (meta && key === 's') {
      e.preventDefault();
      store.saveProject().then(r => store.emitChange('toast', {level: 'info', text: r.text})).catch(err => store.emitChange('toast', {level: 'error', text: err.message}));
      return;
    }
    if (meta && key === 'j') {
      e.preventDefault();
      if (e.shiftKey) {
        splitOrientation = splitOrientation === 'right' ? 'bottom' : 'right';
        applySplitLayout();
      } else if (terminalHidden) {
        toggleTerminalVisibility(false);
        ghosttyPane.focus();
      } else if (ghosttyPane.containsFocus()) {
        if (store.projection === 'stage') stage.root.focus();
        else projections.focus();
      } else {
        ghosttyPane.focus();
      }
      return;
    }
    if (meta && ['1', '2', '3', '4', '5'].includes(key)) {
      e.preventDefault();
      const map = {'1': 'stage', '2': 'graph', '3': 'ontology', '4': 'matrix', '5': 'history'};
      store.setProjection(map[key]);
      return;
    }

    if (e.defaultPrevented) return;
    if (palette.isOpen()) {
      if (key === 'escape') { palette.close(); e.preventDefault(); }
      return;
    }

    if ((!inGhostty || key === 'escape') && projections.handleKeydown(e)) return;

    // Route single-key CAD shortcuts ONLY when STAGE owns focus (never while typing in Ghostty or Command Palette!)
    if (store.projection === 'stage' && !inGhostty) {
      stage.handleStageKeydown(e);
    }
  });

  window.addEventListener('keyup', e => {
    if (!ghosttyPane.containsFocus()) stage.handleStageKeyup(e);
  });

  // ── 4. Initialize Local Session Bridge + True Ghostty WASM Pane ──
  await store.initBridge();
  await ghosttyPane.mount();

  // Restore last opened desktop project & wire macOS Finder open + Cmd+Q clean exit
  if (isTauri()) {
    listen('app-exit-requested', async () => {
      try {
        await invoke('complete_app_exit');
      } catch { /* wait if saving */ }
    }).catch(() => {});

    listen('project-open-requested', async () => {
      try {
        const path = await invoke('take_project_open').catch(() => null);
        if (typeof path === 'string' && path) await store.openProjectByPath(path);
      } catch (err) {
        store.emitChange('toast', {level: 'error', text: `打开项目失败：${err?.message || err}`});
      }
    }).catch(() => {});

    try {
      const pendingPath = await invoke('take_project_open').catch(() => null);
      if (typeof pendingPath === 'string' && pendingPath) {
        await store.openProjectByPath(pendingPath);
      } else {
        const sessRaw = await invoke('read_app_session').catch(() => null);
        const sess = typeof sessRaw === 'string' ? JSON.parse(sessRaw) : (typeof sessRaw?.content === 'string' ? JSON.parse(sessRaw.content) : sessRaw);
        const savedPath = sess?.location?.path || sess?.projectPath || null;
        if (savedPath) {
          await store.openProjectByPath(savedPath).catch(() => {});
        }
      }
    } catch { /* stay on clean reticle */ }
  }

  // Expose clean deterministic handle for QA & CLI automation
  globalThis.AgentCVv2 = {store, stage, ghosttyPane, projections, palette};
}

boot().catch(err => {
  const root = document.getElementById('app-v2');
  if (root) root.textContent = `AgentCV v2 启动失败：${err?.message || err}`;
});
