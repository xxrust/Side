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
      if (error?.code === 'SCHEME_COMPILE_FAILED') {
        const comp = store.getSchemeCompilation({force: true});
        const actionsList = comp.canQuickRebind
          ? [
            {
              label: '⚡ 一键编译并运行',
              primary: true,
              onClick: async () => {
                const res = await store.quickRecompileScheme();
                if (res.ok) {
                  store.emitChange('toast', {level: 'info', text: res.text});
                  await runWithToast(scope, options);
                } else {
                  openCompilePopover(true);
                  store.emitChange('toast', {level: 'error', text: res.text});
                }
              },
            },
            {label: '查看原因', onClick: () => openCompilePopover(true)},
          ]
          : [
            {label: '查看编译错误', primary: true, onClick: () => openCompilePopover(true)},
            {label: '交给 Agent 修复', onClick: () => sendCompileFixToAgent(comp.errors)},
          ];
        store.emitChange('toast', {
          level: 'error',
          text: `实算失败：${error.message || error}`,
          actions: actionsList,
          durationMs: 12000,
        });
      } else {
        store.emitChange('toast', {level: 'error', text: `实算失败：${error.message || error}`});
      }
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
  const compileBtn = el('button', 'v2-compile-pill');
  compileBtn.type = 'button';
  compileBtn.hidden = true; // Compiled scheme contributes ZERO pixels!
  compileBtn.onclick = () => openCompilePopover();

  const excBtn = el('button', 'v2-exc-pill');
  excBtn.type = 'button';
  excBtn.hidden = true; // Settled ontology contributes ZERO pixels!
  excBtn.title = '立即处理冲突与待决项（⌘O 查看完整本体）';
  excBtn.onclick = () => openIssueCenter();

  const cmdBtn = el('button', 'v2-cmd-pill', '⌘K');
  cmdBtn.type = 'button';
  cmdBtn.title = '命令板 (/open, /new-project, /save, /compile, /run, /graph, /ontology)';
  rightBar.append(compileBtn, excBtn, cmdBtn);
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

  // Scheme Compile Diagnostics & Quick-Compile Popover
  const compilePopover = el('aside', 'v2-compile-popover');
  compilePopover.hidden = true;
  const closeCompilePopover = () => { compilePopover.hidden = true; };
  const sendCompileFixToAgent = errors => {
    const prompt = store.buildCompileFixPrompt(errors);
    if (!prompt) return;
    closeCompilePopover();
    if (terminalHidden) toggleTerminalVisibility(false);
    ghosttyPane.sendTerminalCommand(prompt);
    ghosttyPane.focus();
  };
  const renderCompilePopover = () => {
    const comp = store.getSchemeCompilation({force: true});
    compilePopover.replaceChildren();
    const head = el('div', 'v2-compile-pop-head');
    head.append(
      el('strong', '', comp.ok ? '✓ 方案已通过编译' : comp.canQuickRebind ? '⚠ 方案待重新编译（本体已更新）' : `⚠ 方案未编译（${comp.errors.length} 项错误）`),
    );
    const closeBtn = el('button', 'v2-compile-pop-close', '✕');
    closeBtn.type = 'button';
    closeBtn.onclick = closeCompilePopover;
    head.append(closeBtn);
    compilePopover.append(head);

    if (comp.ok) {
      compilePopover.append(el('p', 'v2-compile-pop-note', '当前方案结构、引用与共同理解绑定全部一致，可直接运行实算。'));
    } else {
      const list = el('div', 'v2-compile-pop-list');
      for (const err of comp.errors.slice(0, 6)) {
        const item = el('div', 'v2-compile-pop-item');
        item.append(
          el('div', 'v2-compile-pop-code', `${err.code || 'ERROR'}${err.path ? ` · ${err.path}` : ''}`),
          el('div', 'v2-compile-pop-msg', err.message || '方案校验失败'),
        );
        if (err.hint) item.append(el('div', 'v2-compile-pop-hint', err.hint));
        list.append(item);
      }
      if (comp.errors.length > 6) {
        list.append(el('div', 'v2-compile-pop-hint', `其余 ${comp.errors.length - 6} 项错误将在交由 Agent 修复时一并附带。`));
      }
      compilePopover.append(list);
    }

    const actRow = el('div', 'v2-compile-pop-actions');
    if (!comp.ok && comp.canQuickRebind) {
      const quickBtn = el('button', 'v2-compile-act is-primary', '⚡ 一键重新编译');
      quickBtn.type = 'button';
      quickBtn.onclick = async () => {
        const res = await store.quickRecompileScheme();
        renderHeader();
        if (res.ok) {
          closeCompilePopover();
          store.emitChange('toast', {level: 'info', text: res.text});
        } else {
          renderCompilePopover();
          store.emitChange('toast', {level: 'error', text: res.text});
        }
      };
      const quickRunBtn = el('button', 'v2-compile-act', '⚡ 编译并运行本图');
      quickRunBtn.type = 'button';
      quickRunBtn.onclick = async () => {
        const res = await store.quickRecompileScheme();
        renderHeader();
        if (res.ok) {
          closeCompilePopover();
          store.emitChange('toast', {level: 'info', text: res.text});
          await runWithToast('current');
        } else {
          renderCompilePopover();
          store.emitChange('toast', {level: 'error', text: res.text});
        }
      };
      actRow.append(quickBtn, quickRunBtn);
    }
    if (!comp.ok) {
      const fixBtn = el('button', `v2-compile-act${comp.canQuickRebind ? '' : ' is-primary'}`, '交给 Agent 修复并编译');
      fixBtn.type = 'button';
      fixBtn.onclick = () => sendCompileFixToAgent(comp.errors);
      actRow.append(fixBtn);
    }
    const recheckBtn = el('button', 'v2-compile-act', '重新检查');
    recheckBtn.type = 'button';
    recheckBtn.onclick = () => {
      renderHeader();
      renderCompilePopover();
    };
    actRow.append(recheckBtn);
    compilePopover.append(actRow);
  };
  const openCompilePopover = (forceOpen = false) => {
    if (!forceOpen && !compilePopover.hidden) {
      closeCompilePopover();
      return;
    }
    closeIssueCenter();
    renderCompilePopover();
    compilePopover.hidden = false;
  };
  store.addEventListener('open-compile-diagnostics', () => openCompilePopover(true));

  // ── Immediate Actionable Exception & Issue Resolution Popup (Zero-Hop Fix) ──
  const issueCenter = el('aside', 'v2-issue-center');
  issueCenter.hidden = true;
  let expandedReplyId = null;
  const closeIssueCenter = () => {
    issueCenter.hidden = true;
    expandedReplyId = null;
  };
  const sendPromptToAgent = prompt => {
    if (!prompt) return;
    closeIssueCenter();
    closeCompilePopover();
    if (terminalHidden) toggleTerminalVisibility(false);
    ghosttyPane.sendTerminalCommand(prompt);
    ghosttyPane.focus();
  };
  const renderIssueCenter = () => {
    const issues = store.getActionableIssues();
    issueCenter.replaceChildren();

    const head = el('div', 'v2-ic-head');
    const titleWrap = el('div', 'v2-ic-title-wrap');
    titleWrap.append(
      el('strong', 'v2-ic-title', issues.missing ? '项目本体尚未建立' : issues.total ? `待处理事项 (${issues.total})` : '所有异常与待决已清零'),
      el('span', 'v2-ic-sub', issues.missing ? '建立后可自动校验方案与检测含义' : '可直接在此处理，无需切换页面'),
    );
    const headActs = el('div', 'v2-ic-head-acts');
    const openFullBtn = el('button', 'v2-ic-link-btn', '完整本体 (⌘O)');
    openFullBtn.type = 'button';
    openFullBtn.onclick = () => {
      closeIssueCenter();
      store.setProjection('ontology');
    };
    const closeBtn = el('button', 'v2-ic-close', '✕');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.onclick = closeIssueCenter;
    headActs.append(openFullBtn, closeBtn);
    head.append(titleWrap, headActs);
    issueCenter.append(head);

    const listWrap = el('div', 'v2-ic-body');

    if (issues.missing) {
      const box = el('div', 'v2-ic-item is-info');
      box.append(
        el('div', 'v2-ic-item-title', '尚未建立项目本体规格'),
        el('p', 'v2-ic-item-desc', '让 Agent 结合当前样本与标注整理一份检测对象、量测和缺陷草案，核对确认后即可生效。'),
      );
      const acts = el('div', 'v2-ic-item-acts');
      const genBtn = el('button', 'v2-ic-btn is-primary', '让 Agent 整理本体草案');
      genBtn.type = 'button';
      genBtn.onclick = () => sendPromptToAgent('请先调用 get_ontology 核对当前画布标注与样本，整理检测对象、量测与缺陷定义后调用 propose_ontology 提交草案供我确认。');
      acts.append(genBtn);
      box.append(acts);
      listWrap.append(box);
      issueCenter.append(listWrap);
      return;
    }

    if (issues.pendingDraft) {
      const d = issues.pendingDraft;
      const box = el('div', 'v2-ic-item is-pending');
      box.append(
        el('div', 'v2-ic-item-head', ''),
      );
      box.firstChild.append(
        el('span', 'v2-ic-tag is-pending', '待核对草案'),
        el('strong', 'v2-ic-item-title', `rev.${d.baseRevision} → rev.${d.baseRevision + 1}（${d.entryCount} 项）`),
      );
      box.append(el('p', 'v2-ic-item-desc', d.reason));
      const acts = el('div', 'v2-ic-item-acts');
      const acceptBtn = el('button', 'v2-ic-btn is-primary', '确认采用');
      acceptBtn.type = 'button';
      acceptBtn.onclick = () => {
        try {
          store.confirmOntologyProposal(d.id);
          renderHeader();
          renderIssueCenter();
        } catch (err) {
          store.emitChange('toast', {level: 'error', text: String(err?.message || err)});
        }
      };
      const rejectBtn = el('button', 'v2-ic-btn', '驳回');
      rejectBtn.type = 'button';
      rejectBtn.onclick = () => {
        try {
          store.rejectOntologyProposal(d.id);
          renderHeader();
          renderIssueCenter();
        } catch (err) {
          store.emitChange('toast', {level: 'error', text: String(err?.message || err)});
        }
      };
      const diffBtn = el('button', 'v2-ic-btn', '查看详情');
      diffBtn.type = 'button';
      diffBtn.onclick = () => {
        closeIssueCenter();
        store.setProjection('ontology');
      };
      acts.append(acceptBtn, rejectBtn, diffBtn);
      box.append(acts);
      listWrap.append(box);
    }

    // 1. Conflicts (blocking issues first)
    for (const c of issues.conflicts) {
      const box = el('div', 'v2-ic-item is-conflict');
      const rowHead = el('div', 'v2-ic-item-head');
      rowHead.append(
        el('span', 'v2-ic-tag is-conflict', '冲突'),
        el('strong', 'v2-ic-item-title', c.title),
      );
      box.append(rowHead, el('p', 'v2-ic-item-desc', c.summary));
      const acts = el('div', 'v2-ic-item-acts');
      if (c.kind === 'scheme-sync' && c.canQuickRebind) {
        const fixNow = el('button', 'v2-ic-btn is-primary', '⚡ 一键重绑并编译');
        fixNow.type = 'button';
        fixNow.onclick = async () => {
          const res = await store.quickRecompileScheme();
          store.emitChange('toast', {level: res.ok ? 'info' : 'error', text: res.text});
          renderHeader();
          renderIssueCenter();
        };
        acts.append(fixNow);
      }
      const askAgent = el('button', `v2-ic-btn${c.canQuickRebind ? '' : ' is-primary'}`, '交 Agent 核对修复');
      askAgent.type = 'button';
      askAgent.onclick = () => sendPromptToAgent(
        c.kind === 'scheme-sync'
          ? store.buildCompileFixPrompt(c.errors)
          : `请核对并解决项目本体冲突项「${c.title}」(${c.id})：${c.summary}，然后提交修订供我确认。`,
      );
      acts.append(askAgent);
      box.append(acts);
      listWrap.append(box);
    }

    // 2. Unsettled / Open questions
    for (const item of issues.unsettled) {
      const box = el('div', 'v2-ic-item is-open');
      const rowHead = el('div', 'v2-ic-item-head');
      rowHead.append(
        el('span', 'v2-ic-tag is-open', item.state === 'assumed' ? '待拍板' : '待决'),
        el('strong', 'v2-ic-item-title', item.title),
      );
      box.append(rowHead);
      if (item.summary) box.append(el('p', 'v2-ic-item-desc', item.summary));

      const acts = el('div', 'v2-ic-item-acts');
      const replyBtn = el('button', 'v2-ic-btn is-primary', expandedReplyId === item.id ? '收起输入' : '拍板 / 回复');
      replyBtn.type = 'button';
      replyBtn.disabled = Boolean(issues.pendingDraft);
      replyBtn.onclick = () => {
        expandedReplyId = expandedReplyId === item.id ? null : item.id;
        renderIssueCenter();
        if (expandedReplyId === item.id) {
          issueCenter.querySelector('.v2-ic-reply-input')?.focus();
        }
      };

      const acceptAsIsBtn = el('button', 'v2-ic-btn', '按现状确认');
      acceptAsIsBtn.type = 'button';
      acceptAsIsBtn.disabled = Boolean(issues.pendingDraft);
      acceptAsIsBtn.title = '保留当前参数/假设作为已确认结论，并清除该待决项';
      acceptAsIsBtn.onclick = async () => {
        const res = await store.resolveOntologyEntry(item.id, {decision: 'known'});
        store.emitChange('toast', {level: res.ok ? 'info' : 'error', text: res.text});
        renderHeader();
        renderIssueCenter();
      };

      const agentBtn = el('button', 'v2-ic-btn', '交 Agent 核实');
      agentBtn.type = 'button';
      agentBtn.onclick = () => sendPromptToAgent(
        `请核实并收口待决项「${item.title}」(${item.id})：${item.summary || '请结合当前实测样本给出具体数据依据和建议结论，再通过 propose_ontology 提交修订。'}`,
      );
      acts.append(replyBtn, acceptAsIsBtn, agentBtn);
      box.append(acts);

      if (expandedReplyId === item.id) {
        const form = el('form', 'v2-ic-reply-form');
        const input = el('input', 'v2-ic-reply-input');
        input.type = 'text';
        input.placeholder = '输入确认结论（例如：保持当前范围、公差按 ±5 px 执行…）';
        const saveBtn = el('button', 'v2-ic-btn is-primary', '保存结项');
        saveBtn.type = 'submit';
        form.onsubmit = async ev => {
          ev.preventDefault();
          const note = input.value.trim();
          const res = await store.resolveOntologyEntry(item.id, {decision: 'known', note});
          expandedReplyId = null;
          store.emitChange('toast', {level: res.ok ? 'info' : 'error', text: res.text});
          renderHeader();
          renderIssueCenter();
        };
        form.append(input, saveBtn);
        box.append(form);
      }
      listWrap.append(box);
    }

    // 3. Unverified items
    for (const item of issues.unverified) {
      const box = el('div', 'v2-ic-item is-info');
      const rowHead = el('div', 'v2-ic-item-head');
      rowHead.append(
        el('span', 'v2-ic-tag is-info', '未验'),
        el('strong', 'v2-ic-item-title', item.title),
      );
      box.append(rowHead, el('p', 'v2-ic-item-desc', item.summary));
      const acts = el('div', 'v2-ic-item-acts');
      if (item.kind === 'scheme-unbound' && item.canQuickRebind) {
        const bindBtn = el('button', 'v2-ic-btn is-primary', '⚡ 一键绑定本体');
        bindBtn.type = 'button';
        bindBtn.onclick = async () => {
          const res = await store.quickRecompileScheme();
          store.emitChange('toast', {level: res.ok ? 'info' : 'error', text: res.text});
          renderHeader();
          renderIssueCenter();
        };
        acts.append(bindBtn);
      } else if (item.entry) {
        const okBtn = el('button', 'v2-ic-btn is-primary', '标记已确认');
        okBtn.type = 'button';
        okBtn.onclick = async () => {
          const res = await store.resolveOntologyEntry(item.id, {decision: 'known'});
          store.emitChange('toast', {level: res.ok ? 'info' : 'error', text: res.text});
          renderHeader();
          renderIssueCenter();
        };
        acts.append(okBtn);
      }
      box.append(acts);
      listWrap.append(box);
    }

    if (!issues.pendingDraft && !issues.conflicts.length && !issues.unsettled.length && !issues.unverified.length) {
      const empty = el('div', 'v2-ic-empty');
      empty.append(
        el('strong', '', '✓ 当前无待处理异常'),
        el('p', '', '方案编译、本体同步与待决问题均已清零。'),
      );
      listWrap.append(empty);
    }

    issueCenter.append(listWrap);
  };
  const openIssueCenter = (forceOpen = false) => {
    if (!forceOpen && !issueCenter.hidden) {
      closeIssueCenter();
      return;
    }
    closeCompilePopover();
    renderIssueCenter();
    issueCenter.hidden = false;
  };
  store.addEventListener('open-issue-center', () => openIssueCenter(true));

  // Subtle toast line (supports inline action buttons for quick compile / recovery)
  const toastEl = el('div', 'v2-toast');
  toastEl.hidden = true;
  let toastTimer = null;
  store.addEventListener('toast', e => {
    const {text, level = 'info', actions: toastActions = null, durationMs = null} = e.detail || {};
    if (!text) return;
    toastEl.replaceChildren();
    toastEl.dataset.level = level;
    toastEl.classList.toggle('has-actions', Boolean(toastActions?.length));
    toastEl.append(el('span', 'v2-toast-text', text));
    if (Array.isArray(toastActions) && toastActions.length) {
      const actWrap = el('span', 'v2-toast-actions');
      for (const act of toastActions) {
        const btn = el('button', `v2-toast-btn${act.primary ? ' is-primary' : ''}`, act.label);
        btn.type = 'button';
        btn.onclick = async () => {
          toastEl.hidden = true;
          clearTimeout(toastTimer);
          await act.onClick?.();
        };
        actWrap.append(btn);
      }
      const dismiss = el('button', 'v2-toast-close', '✕');
      dismiss.type = 'button';
      dismiss.setAttribute('aria-label', '关闭提示');
      dismiss.onclick = () => {
        toastEl.hidden = true;
        clearTimeout(toastTimer);
      };
      actWrap.append(dismiss);
      toastEl.append(actWrap);
    }
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    const ttl = durationMs ?? (toastActions?.length ? 12000 : 3400);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, ttl);
  });

  body.append(stageSlot, resizer, ghosttyPane.root);
  root.append(header, body, compilePopover, issueCenter, palette.backdrop, toastEl, fileInput);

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

    // Scheme compilation status: compiled scheme = ZERO pixels; uncompiled/stale stays visible with 1-click compile.
    const comp = store.getSchemeCompilation();
    compileBtn.hidden = !comp.hasScheme || comp.ok;
    if (comp.hasScheme && !comp.ok) {
      compileBtn.classList.toggle('is-rebindable', comp.canQuickRebind);
      compileBtn.classList.toggle('is-error', !comp.canQuickRebind);
      compileBtn.textContent = comp.canQuickRebind
        ? '⚠ 方案待重编'
        : `⚠ 方案未编译 (${comp.errors.length})`;
      compileBtn.title = comp.canQuickRebind
        ? `${comp.summary} · 点击一键重新编译`
        : `${comp.summary} · 点击查看编译错误或交给 Agent 修复`;
    } else if (!compilePopover.hidden) {
      closeCompilePopover();
    }

    // Management by Exception: settled ontology = ZERO pixels!
    // Missing or pending ontology stays visible so users never mistake blank for settled.
    const ex = store.ontologyExceptions();
    excBtn.hidden = ex.total === 0 && !ex.missing;
    excBtn.classList.toggle('is-empty', ex.missing);
    excBtn.classList.toggle('is-pending', ex.hasPending && !ex.conflict);
    excBtn.classList.toggle('is-conflict', ex.conflict > 0);
    if (ex.missing) {
      excBtn.textContent = '本体 · 未建立';
      excBtn.title = '点击立即让 Agent 建立项目本体草案（⌘O 打开本体视图）';
    } else if (ex.total > 0) {
      const parts = [];
      if (ex.hasPending) parts.push('待核对草案');
      if (ex.conflict) parts.push(`${ex.conflict} 冲突`);
      const otherUnsettled = ex.hasPending ? Math.max(0, ex.unsettled - 1) : ex.unsettled;
      if (otherUnsettled) parts.push(`${otherUnsettled} 待决`);
      if (ex.unverified) parts.push(`${ex.unverified} 未验`);
      excBtn.textContent = `${parts.join(' · ')} ▾`;
      excBtn.title = '点击立即弹出待处理窗口直接修复（⌘O 打开完整本体视图）';
    }
  }

  store.addEventListener('change', event => {
    if (event.detail?.kind !== 'run-progress' || event.detail.scope === 'dataset') renderHeader();
    if (!issueCenter.hidden && ['ontology-changed', 'scheme-compiled', 'project-updated', 'project-loaded'].includes(event.detail?.kind)) {
      renderIssueCenter();
    }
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
        schemeCompilation: store.getSchemeCompilation({force: true}),
        onBackToStudio: closeFactoryOverlay,
        onQuickCompile: async () => {
          const res = await store.quickRecompileScheme();
          renderHeader();
          return {...res, compilation: store.getSchemeCompilation({force: true})};
        },
        onSendCompileFixToAgent: errors => {
          closeFactoryOverlay();
          sendCompileFixToAgent(errors);
        },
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

  window.addEventListener('pointerdown', e => {
    if (!issueCenter.hidden && !issueCenter.contains(e.target) && !excBtn.contains(e.target)) {
      closeIssueCenter();
    }
    if (!compilePopover.hidden && !compilePopover.contains(e.target) && !compileBtn.contains(e.target)) {
      closeCompilePopover();
    }
  });

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (!issueCenter.hidden || !compilePopover.hidden)) {
      e.preventDefault();
      e.stopPropagation();
      closeIssueCenter();
      closeCompilePopover();
      return;
    }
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
