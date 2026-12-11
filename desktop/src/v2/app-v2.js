/**
 * AgentCV v2 Workbench Entry Point — Spatial Optical Companion for Ghostty CLI.
 *
 * Zero left rail. Zero top ontology pill strip. Zero CRUD buttons. Zero mascots.
 * Default layout: 28px hairline header + 66% Full-Bleed Vision Stage + 34% Real Ghostty VT Pane.
 */

import {invoke, isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {SessionStore} from './session-store.js';
import {VisionStage} from './vision-stage.js';
import {GhosttyPane} from './ghostty-pane.js';
import {ProjectionHost, CommandPalette} from './projections.js';
import {mountDatasetControls} from './dataset-controls.js';
import {FactoryRuntimeHmi} from '../factory/runtime-hmi.js';
import '../factory/runtime-hmi.css';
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
  const prevImgBtn = el('button', 'v2-step-pill v2-nav-btn', '‹');
  const crumbEl = el('button', 'v2-crumb v2-crumb-btn');
  const nextImgBtn = el('button', 'v2-step-pill v2-nav-btn', '›');
  const leftBar = el('div', 'v2-head-left');
  const actions = el('div', 'v2-head-actions');
  const verdictBtn = el('button', 'v2-step-pill v2-verdict-pill');
  const runCurrentBtn = el('button', 'v2-step-pill', '▶ 运行本图');
  const runNextBtn = el('button', 'v2-step-pill', '▶| 跑下一张');
  const runBatchBtn = el('button', 'v2-step-pill', '▶▶ 连续运行');
  const stepBtn = el('button', 'v2-step-pill', '流程图');
  const resultsBtn = el('button', 'v2-step-pill', '结果矩阵');
  const factoryBtn = el('button', 'v2-step-pill', '产线预演');
  for (const button of [prevImgBtn, crumbEl, nextImgBtn, verdictBtn, runCurrentBtn, runNextBtn, runBatchBtn, stepBtn, resultsBtn, factoryBtn]) {
    button.type = 'button';
  }
  prevImgBtn.title = '切换到上一张原图 ([)';
  prevImgBtn.setAttribute('aria-label', '上一张原图');
  nextImgBtn.title = '切换到下一张原图 (])';
  nextImgBtn.setAttribute('aria-label', '下一张原图');
  crumbEl.title = '点击展开/收起样本图集胶片条 (⌘B)';
  prevImgBtn.onclick = () => store.stepImage(-1);
  nextImgBtn.onclick = () => store.stepImage(1);
  verdictBtn.onclick = () => store.setProjection('matrix', store.activeImage()?.id);
  runCurrentBtn.title = '在当前干净原图 (L0) 上执行实算（不含标注涂鸦）';
  runNextBtn.title = '切换到下一张待检原图并立即实算';
  runBatchBtn.title = '连续运行全图集，并实时在画布上逐张切换原图显示结果';
  stepBtn.title = '展开全屏方案流程图 (⌘G)';
  stepBtn.onclick = () => store.setProjection(store.projection === 'graph' ? 'stage' : 'graph');
  resultsBtn.onclick = () => store.setProjection(store.projection === 'matrix' ? 'stage' : 'matrix');
  factoryBtn.title = '打开离线触控产线预演界面 (/factory)';
  factoryBtn.onclick = () => store.executeSlashCommand('/factory');

  async function runWithToast(scope, options) {
    try {
      const result = scope === 'next'
        ? await store.runNextImage(options)
        : await store.runInspection(scope, options);
      store.emitChange('toast', {level: result.ok ? 'info' : 'warn', text: result.text});
    } catch (error) {
      store.emitChange('toast', {level: 'error', text: `实算失败：${error.message || error}`});
    }
  }

  runCurrentBtn.onclick = () => runWithToast('current');
  runNextBtn.onclick = () => runWithToast('next');
  runBatchBtn.onclick = () => {
    if (store.busy && store.runScope === 'dataset') store.stopInspection();
    else runWithToast('dataset');
  };
  leftBar.append(prevImgBtn, crumbEl, nextImgBtn, verdictBtn);
  actions.append(runCurrentBtn, runNextBtn, runBatchBtn, stepBtn, resultsBtn, factoryBtn);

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
  header.append(leftBar, actions, rightBar);

  // ── 2. Main Split Body (Vision Stage 66% + Resizer + Ghostty Pane 34%) ──
  const body = el('main', 'v2-body');
  let splitOrientation = 'right'; // 'right' | 'bottom'
  let splitRatio = 0.66;
  let terminalHidden = false;

  let ghosttyPane;
  const sendExplainPrompt = built => {
    if (!built?.prompt) return;
    if (terminalHidden) toggleTerminalVisibility(false);
    ghosttyPane.sendTerminalCommand(built.prompt);
    ghosttyPane.focus();
  };

  const deliverIssueTask = async prompt => {
    await ghosttyPane.sendIssueTask(prompt);
    if (terminalHidden) toggleTerminalVisibility(false);
  };
  const stage = new VisionStage({
    store,
    onIssueTask: deliverIssueTask,
    onQuoteToken: (token, label) => {
      ghosttyPane.rememberIssueQuote(token, stage.issuePanel);
      ghosttyPane.injectToken(label ? token + ' ' + JSON.stringify(label) : token);
    },
    onRunStep: focusNodeId => runWithToast('current', {focusNodeId, diagnostics: true, preserveView: true}),
    onRequestFocusTerminal: () => {
      if (terminalHidden) toggleTerminalVisibility(false);
      ghosttyPane.focus();
    },
  });
  crumbEl.onclick = () => stage.toggleFilmstrip();

  const projections = new ProjectionHost({
    store,
    onQuoteToken: token => ghosttyPane.injectToken(token),
    onExplainNode: sendExplainPrompt,
  });
  store.addEventListener('explain-node', e => sendExplainPrompt(e.detail));

  const stageSlot = el('div', 'v2-stage-slot');
  stageSlot.append(stage.root, projections.root);

  const resizer = el('div', 'v2-resizer');
  resizer.title = '拖动调整视觉舞台与 Ghostty 终端比例';

  ghosttyPane = new GhosttyPane({
    store,
    onOpenExternalLink: (uri, opts) => store.openTerminalLink(uri, opts).then(r => {
      if (r?.text) store.emitChange('toast', {level: r.ok ? 'info' : 'warn', text: r.text});
    }).catch(err => store.emitChange('toast', {level: 'error', text: '打开链接失败：' + (err?.message || err)})),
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

  store.addEventListener('marks-changed', event => {
    const {mark, imageId} = event.detail;
    if (mark && imageId === store.activeImage()?.id) {
      // The stage paints the committed annotation before the next keyboard event.
      queueMicrotask(() => {
        if (imageId === store.activeImage()?.id) ghosttyPane.rememberIssueQuote(null, stage.issuePanel, mark.number);
      });
    }
  });

  const palette = new CommandPalette({
    store,
    onIssuePanel: mode => {
      if (store.projection !== 'stage') store.setProjection('stage');
      if (mode === 'submit') stage.issuePanel.grouping();
      else stage.issuePanel.history();
    },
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
  const datasetControls = mountDatasetControls(store,stage);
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

    const hasNav = imgs.length > 1;
    prevImgBtn.hidden = !hasNav;
    nextImgBtn.hidden = !hasNav;
    prevImgBtn.disabled = !hasNav;
    nextImgBtn.disabled = !hasNav;

    const hasSteps = Boolean(store.project.purposeScheme?.operatorGraph?.nodes?.length);
    const isDatasetRunning = store.busy && store.runScope === 'dataset';
    runCurrentBtn.hidden = !hasSteps;
    runCurrentBtn.disabled = store.busy || !img;
    runNextBtn.disabled = store.busy || imgs.length < 2;
    runNextBtn.hidden = !hasSteps || imgs.length < 2;
    runBatchBtn.hidden = !hasSteps;
    runBatchBtn.disabled = (store.busy && !isDatasetRunning) || !imgs.length;
    resultsBtn.hidden = !hasSteps;
    stepBtn.textContent = hasSteps ? '流程图' : '流程图 · 未形成';
    stepBtn.classList.toggle('is-empty', !hasSteps);
    stepBtn.title = hasSteps ? '展开全屏方案流程图 (⌘G)' : '当前尚未形成流程图；点击查看说明 (⌘G)';
    runBatchBtn.classList.toggle('is-stop', isDatasetRunning);
    runCurrentBtn.textContent = store.runScope === 'current' ? '运行中…' : '▶ 运行本图';
    const progress = store.runProgress;
    runBatchBtn.textContent = isDatasetRunning
      ? `■ 停止 (${progress?.processed ?? 0}/${progress?.total ?? imgs.length})`
      : '▶▶ 连续运行';
    for (const [button, view] of [[stepBtn, 'graph'], [resultsBtn, 'matrix']]) {
      const active = store.projection === view;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }

    const {processed, total, matched, mismatched, faults, hasExecution} = store.getDatasetSummary();
    const issues = [mismatched && `${mismatched}不符`, faults && `${faults}故障`].filter(Boolean);
    resultsBtn.textContent = hasExecution
      ? `结果 ${processed}/${total}${issues.length ? ' · ' + issues.join(' · ') : total > 0 && matched === total ? ' ✓' : ''}`
      : '结果矩阵';

    const verdict = img && store.getImageVerdict(img.id);
    verdictBtn.hidden = !verdict;
    if (verdict) {
      const {quality, regressionStatus, categoryTitle, executionStatus} = verdict;
      const compared = {MATCH: '相符', MISMATCH: '不符', UNLABELLED: '未标注', UNLABELED: '未标注',
        UNMAPPED: '标签未映射', NOT_EVALUATED: '未比对'}[regressionStatus];
      const shortTitle = categoryTitle.split(/[（(]/u)[0].trim();
      verdictBtn.textContent = [shortTitle, compared].filter(Boolean).join(' · ');
      verdictBtn.title = [categoryTitle, compared].filter(Boolean).join(' · ');
      verdictBtn.dataset.tone = executionStatus === 'FAULT' || regressionStatus === 'MISMATCH' ? 'error'
        : quality === 'bad' ? 'warn' : quality === 'good' || regressionStatus === 'MATCH' ? 'ok' : '';
    }

    // Management by Exception: settled ontology = ZERO pixels!
    // Missing or pending ontology stays visible so users never mistake blank for settled.
    const ex = store.ontologyExceptions();
    excBtn.hidden = ex.total === 0 && !ex.missing;
    excBtn.classList.toggle('is-empty', ex.missing);
    excBtn.classList.toggle('is-pending', ex.hasPending && !ex.conflict);
    excBtn.classList.toggle('is-conflict', ex.conflict > 0);
    if (ex.missing) {
      excBtn.textContent = '本体 · 未建立 ⌘O';
      excBtn.title = '当前尚未建立项目本体；点击查看说明或让 Agent 整理本体草案 (⌘O)';
    } else if (ex.total > 0) {
      const parts = [];
      if (ex.hasPending) parts.push('待核对草案');
      if (ex.conflict) parts.push(`${ex.conflict} 冲突`);
      const otherUnsettled = ex.hasPending ? Math.max(0, ex.unsettled - 1) : ex.unsettled;
      if (otherUnsettled) parts.push(`${otherUnsettled} 待决`);
      if (ex.unverified) parts.push(`${ex.unverified} 未验`);
      excBtn.textContent = `${parts.join(' · ')} ⌘O`;
      excBtn.title = ex.hasPending ? 'Agent 已提交本体草案，点击核对并确认 (⌘O)' : '查看项目本体未决项 (⌘O)';
    }
  }

  store.addEventListener('change', event => {
    if (event.detail?.kind !== 'run-progress' || event.detail.scope === 'dataset') renderHeader();
  });

  // ── Factory Runtime HMI Full-Screen Overlay (/factory & /export-factory) ──
  let factoryOverlay = null;
  let factoryHmi = null;
  const closeFactoryOverlay = () => {
    factoryHmi?.destroy();
    factoryHmi = null;
    factoryOverlay?.remove();
    factoryOverlay = null;
  };
  store.addEventListener('open-factory-hmi', async () => {
    try {
      const bundle = await store.buildFactoryBundle();
      closeFactoryOverlay();
      factoryOverlay = el('div', 'v2-factory-overlay');
      document.body.append(factoryOverlay);
      factoryHmi = new FactoryRuntimeHmi(factoryOverlay, {
        bundle,
        previewMode: true,
        onBackToStudio: closeFactoryOverlay,
        onPreviewParams: ({sample, paramOverrides, signal}) =>
          store.previewFactoryParams({sampleId: sample?.baseSampleId || sample?.id, paramOverrides, signal}),
      });
    } catch (err) {
      store.emitChange('toast', {level: 'error', text: `启动产线预演失败：${err?.message || err}`});
    }
  });
  store.addEventListener('export-factory-bundle', event => {
    const bundle = event.detail?.bundle;
    if (!bundle) return;
    const filename = `${(bundle.manifest.name || 'recipe').replace(/[^\w\u4e00-\u9fa5-]+/g, '-')}-v${bundle.manifest.version}.agentcv-bundle.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], {type: 'application/json;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    store.emitChange('toast', {level: 'info', text: `已导出离线配方包：${filename}`});
  });

  renderHeader();
  applySplitLayout();

  // ── 3. Exclusive Keyboard Focus State Machine (Zero Shortcut Leakage into Ghostty PTY) ──
  window.addEventListener('compositionstart', () => { store.activity.composition = true; });
  window.addEventListener('compositionend', () => { store.activity.composition = false; });
  window.addEventListener('blur', () => { store.activity.windowActive = false; });
  window.addEventListener('focus', () => { store.activity.windowActive = true; });

  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || store.activity.composition ||
        (!store.externalPreview && !store.externalPreviewRequest) ||
        store.projection !== 'stage' || palette.isOpen()) return;
    e.preventDefault();
    e.stopPropagation();
    store.clearExternalPreview();
    stage.root.focus({preventScroll: true});
  }, {capture: true});

  window.addEventListener('keydown', e => {
    if (factoryOverlay) {
      if (e.key === 'Escape') { e.preventDefault(); closeFactoryOverlay(); }
      return;
    }
    if (stage.markEditor?.open || document.querySelector('.v2-vm-export[open]') || datasetControls.dialog.open || stage.issuePanel.dialog.open || store.activity.composition || e.isComposing) return;
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
    const inGhostty = ghosttyPane.containsFocus();
    // Preserve Unix/readline Ctrl+K/B/J/G/O inside real Ghostty PTY on macOS; use ⌘ for workbench accelerators.
    const meta = (isMac && inGhostty) ? e.metaKey : (e.metaKey || e.ctrlKey);
    const key = e.key.toLowerCase();

    if (meta && key === 'k') {
      e.preventDefault();
      if (palette.isOpen()) palette.close();
      else if (store.projection === 'stage' && !inGhostty && store.issues.data.draft.length &&
          !e.target?.closest?.('input,textarea,[contenteditable="true"]')) stage.issuePanel.grouping();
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
  await store.loadCompanionState();

  if (isTauri()) {
    await listen('app-exit-requested', async () => {
      await store.pendingSave?.promise?.catch(err => store.emitChange('toast', {level:'error',text:String(err)}));
      await store.issues.flush().catch(err => store.emitChange('toast', {level: 'error', text: String(err)}));
      await store.saveCompanionState({immediate: true}).catch(err => {
        store.emitChange('toast', {level: 'warn', text: `无法保存 AgentCV v2 恢复资料：${err?.message || err}`});
      });
      try {
        await invoke('complete_app_exit');
      } catch { /* wait if saving */ }
    }).catch(() => {});

    const openProject = async path => {
      if (typeof path !== 'string' || !path) return false;
      try {
        await store.openProjectByPath(path);
        return true;
      } catch (err) {
        store.emitChange('toast', {level: 'error', text: `打开项目失败：${err?.message || err}`});
        return false;
      }
    };
    const openFinderProject = async () => openProject(await invoke('take_project_open').catch(() => null));
    const restoreProject = async () => {
      if (await openFinderProject()) return;
      if (await openProject(store.companionState.lastProjectPath)) return;
      try {
        const sessRaw = await invoke('read_app_session').catch(() => null);
        const sess = typeof sessRaw === 'string' ? JSON.parse(sessRaw) : (typeof sessRaw?.content === 'string' ? JSON.parse(sessRaw.content) : sessRaw);
        const savedPath = sess?.location?.path || sess?.projectPath || null;
        if (savedPath !== store.companionState.lastProjectPath) await openProject(savedPath);
      } catch { /* stay on clean reticle */ }
    };
    let projectOpens = restoreProject();
    await listen('project-open-requested', () => {
      projectOpens = projectOpens.then(openFinderProject);
    }).catch(() => {});
    // Check the native queue again once the listener is registered.
    projectOpens = projectOpens.then(openFinderProject);
    await projectOpens;
  }
  await ghosttyPane.mount();

  // Expose clean deterministic handle for QA & CLI automation
  globalThis.AgentCVv2 = {store, stage, ghosttyPane, projections, palette};
}

boot().catch(err => {
  const root = document.getElementById('app-v2');
  if (root) root.textContent = `AgentCV v2 启动失败：${err?.message || err}`;
});
