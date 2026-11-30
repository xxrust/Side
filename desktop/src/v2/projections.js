import {invoke, isTauri} from '@tauri-apps/api/core';
import {createInspectionRecords} from '../inspection-records.js';
import {projectSchemeStatus} from '../purpose-project-status.js';
import {buildCurrentSchemeFlow} from '../current-scheme-flow.js';
import {understandingState, understandingEntries} from '../project-understanding.js';
import {formatQuoteToken} from './visual-ref-protocol.js';
import {layoutFlowchart, mountFlowchart} from './tui-flowchart.js';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function cell(text, cls = '') {
  const node = el('span', cls, text);
  node.title = text;
  return node;
}

function cursor() {
  const node = el('span', 'v2-tui-cursor', '▸');
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function keyHints(footer, actions) {
  footer.replaceChildren();
  for (const [keys, label, action] of actions) {
    const hint = el(action ? 'button' : 'span', 'v2-tui-hint');
    if (action) {
      hint.type = 'button';
      hint.onclick = action;
    }
    hint.append(el('kbd', '', keys), document.createTextNode(` ${label}`));
    footer.append(hint);
  }
}

function graphData(project) {
  const scheme = project.purposeScheme;
  const declared = scheme?.operatorGraph?.nodes || [];
  const canonical = buildCurrentSchemeFlow(project).flow;
  if (canonical?.nodes.some(node => node.boundary)) return canonical;

  const runsByNode = new Map();
  for (const runId of canonical?.schemeRunIds || []) {
    const run = project.data.algorithmRuns?.find(record => record.runId === runId);
    const observed = canonical.nodes.find(node => node.runId === runId && node.kind === 'run');
    if (run && observed) runsByNode.set(run.schemeNodeId, {...observed, run});
  }
  const nodes = declared.map(node => ({
    ...runsByNode.get(node.id),
    id: node.id,
    schemeNodeId: node.id,
    title: scheme.presentation?.nodeTitles?.[node.id] || node.title || node.id,
    kind: node.kind || 'procedure',
    status: node.disabled ? 'DISABLED' : runsByNode.get(node.id)?.status || 'DECLARED',
  }));
  const edges = (scheme?.operatorGraph?.edges || []).map(edge => ({
    ...edge,
    executed: canonical?.edges.some(item => item.schemeFrom === edge.from && item.schemeTo === edge.to),
  }));
  if (nodes.length) {
    const inputId = 'scheme::input';
    for (const node of nodes) {
      if (!edges.some(edge => edge.to === node.id)) edges.push({from: inputId, to: node.id});
    }
    nodes.unshift({id: inputId, kind: 'source', title: 'INPUT'});
  }
  return {nodes, edges};
}

function graphMark(node) {
  if (node.judgement === 'NG' || ['FAULT', 'FAILED', 'TIMEOUT'].includes(node.status)) return ['✗', 'error'];
  if (['SUCCEEDED', 'VALID', 'NOT_FOUND', 'COMPLETED'].includes(node.status)) return ['✓', 'ok'];
  if (node.status === 'RUNNING') return ['●', 'warn'];
  return ['○', 'muted'];
}

function ontologyMark(entry) {
  if (['conflict', 'refuted'].includes(entry.state)) return ['!', 'error'];
  if (entry.kind === 'questions' || ['assumed', 'unresolved', 'unverified', 'unsettled'].includes(entry.state)) return ['?', 'warn'];
  return ['●', 'ok'];
}

function mark(glyph, tone) {
  const node = el('span', 'v2-tui-mark', glyph);
  node.dataset.tone = tone;
  return node;
}

function slotNames(value) {
  const names = Array.isArray(value) ? value.map(slot => slot.id || slot.name || slot) : Object.keys(value || {});
  return names.join(' · ') || '—';
}

function extractDocText(doc) {
  if (!doc) return '';
  if (typeof doc === 'string') {
    const cleaned = doc.replace(/\r/g, '').trim();
    if (!cleaned) return '';
    return cleaned.split(/\n{2,}/).slice(0, 3).map(p => p.replace(/^#+\s*/gm, '').trim()).filter(Boolean).join('\n');
  }
  return doc.summary || doc.description || doc.text || '';
}

function formatCompactValue(value) {
  if (value == null) return '—';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : Number(value.toFixed(3)).toString();
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value.length > 48 ? value.slice(0, 47) + '…' : value;
  if (Array.isArray(value)) {
    const body = value.slice(0, 6).map(formatCompactValue).join(', ');
    return `[${body}${value.length > 6 ? ', …' : ''}]`;
  }
  return '{…}';
}

function flattenParams(obj, prefix = '', out = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'description' || key === 'scope') continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenParams(value, path, out);
    } else {
      out.push([path, formatCompactValue(value)]);
    }
    if (out.length >= 24) break;
  }
  return out;
}

function extractRunMetrics(run) {
  if (!run?.result || typeof run.result !== 'object') return {metrics: [], checks: []};
  const r = run.result;
  const metrics = [];
  const push = (label, value) => { if (value !== undefined && value !== null) metrics.push([label, formatCompactValue(value)]); };
  if (Array.isArray(r.bbox) && r.bbox.length === 4) push('定位框 bbox', `${r.bbox[0]}, ${r.bbox[1]}, ${r.bbox[2]}×${r.bbox[3]} px`);
  if (r.classificationHint != null) push('判定倾向', r.classificationHint);
  if (r.skewSupported != null) push('越界支持', r.skewSupported ? '是' : '否');
  if (r.containedSupported != null) push('包含支持', r.containedSupported ? '是' : '否');
  if (r.modelClearance?.nominalPx != null) push('名义间隙', `${Number(r.modelClearance.nominalPx).toFixed(2)} px`);
  if (r.modelClearance?.candidateFamilyMinimumPx != null) push('候选簇最小间隙', `${Number(r.modelClearance.candidateFamilyMinimumPx).toFixed(2)} px`);
  if (Number.isFinite(r.brightFrac)) push('焊缝亮带占比', `${(r.brightFrac * 100).toFixed(1)}%`);
  if (Number.isFinite(r.minSideBrightFrac)) push('单边最小亮带', `${(r.minSideBrightFrac * 100).toFixed(1)}%`);
  if (Number.isFinite(r.bandMean)) push('环带均值', r.bandMean.toFixed(1));
  if (Number.isFinite(r.contrastDelta)) push('内外对比差 ΔI', r.contrastDelta.toFixed(1));
  if (Number.isFinite(r.bandPixels)) push('环带像素数', r.bandPixels);
  if (!metrics.length) {
    for (const [k, v] of Object.entries(r)) {
      if (['boundaryChecks', 'scope', 'decisionTrials', 'candidateSummary', 'selectedModel', 'directionalSource', 'plausibleCandidateKeys'].includes(k)) continue;
      if (v == null || (typeof v === 'object' && !Array.isArray(v))) continue;
      push(k, v);
      if (metrics.length >= 8) break;
    }
  }
  const checks = Array.isArray(r.boundaryChecks) ? r.boundaryChecks : [];
  return {metrics, checks};
}

function buildNumberedCode(code) {
  const pre = el('pre', 'v2-code-view');
  const lines = String(code || '').replace(/\r/g, '').split('\n');
  const frag = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i++) {
    const row = el('span', 'v2-code-line');
    row.append(el('span', 'v2-code-ln', String(i + 1)), document.createTextNode(lines[i] + '\n'));
    frag.append(row);
  }
  pre.append(frag);
  return pre;
}

export class ProjectionHost {
  constructor({store, onQuoteToken, onExplainNode}) {
    this.store = store;
    this.onQuoteToken = onQuoteToken;
    this.onExplainNode = onExplainNode;
    this.graphCodeOpen = false;
    this.root = el('section', 'v2-projection');
    this.root.hidden = true;
    this.root.tabIndex = 0;
    this.root.setAttribute('aria-label', '按需全屏视图');
    this.titleEl = el('header', 'v2-projection-status');
    this.body = el('div', 'v2-projection-body');
    this.detail = el('aside', 'v2-tui-detail');
    this.footer = el('footer', 'v2-tui-footer');
    this.root.append(this.titleEl, this.body, this.detail, this.footer);

    this.view = 'stage';
    this.selection = new Map();
    this.matrixFilter = 'all';
    this.store.addEventListener('projection-changed', event => {
      if (event.detail?.projection === 'matrix' && event.detail.filter) this.matrixFilter = 'all';
      this._closeNodePreview();
      this.render(event.detail?.filter);
      this.focus();
    });
    this.store.addEventListener('project-loaded', () => {
      this.selection.clear();
      this.matrixFilter = 'all';
      this._closeNodePreview();
      this.render();
    });
    this.store.addEventListener('image-selected', () => {
      this._closeNodePreview();
      if (this.view === 'graph') this.render();
    });
    this.store.addEventListener('run-completed', () => this.render());
    this.store.addEventListener('saved', () => { if (this.view === 'history') this.render(); });
    this.store.addEventListener('presentation-applied', () => {
      if (this.store.projection === 'stage') {
        this._closeNodePreview();
        this.render();
      }
    });
  }

  focus() {
    if (!this.root.hidden) this.root.focus({preventScroll: true});
  }

  render(requestedId) {
    const view = this.store.projection;
    if (view !== this.view) this.body.scrollTop = 0;
    this.view = view;
    this.root.hidden = view === 'stage';
    if (this.root.hidden) return;

    this.rows = [];
    this.active = -1;
    this.actions = new Map();
    this.detail.hidden = true;
    this.body.replaceChildren();
    if (view === 'graph') this._renderGraph();
    else if (view === 'ontology') this._renderOntology();
    else if (view === 'matrix') this._renderMatrix();
    else if (view === 'history') this._renderHistory();

    const id = requestedId || this.selection.get(view);
    const index = this.rows.findIndex(row => row.id === id || row.alias === id);
    this._select(Math.max(0, index), true);
  }

  handleKeydown(event) {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false;
    const key = event.key.toLowerCase();
    if (this.root.hidden) {
      if (key !== 'escape' || !this.nodePreview) return false;
      this._closeNodePreview();
    } else if (key === 'escape') {
      this._returnToStage();
    } else if (this.view === 'graph' && ['j', 'k', 'arrowdown', 'arrowup', 'arrowleft', 'arrowright'].includes(key) && this.active >= 0) {
      this._select(this.flowchart.move(this.active, key));
    } else if (['j', 'k', 'arrowdown', 'arrowup'].includes(key) && this.rows.length) {
      this._select(this.active + (key === 'j' || key === 'arrowdown' ? 1 : -1), true);
    } else if (key === 'enter' && event.target?.tagName === 'BUTTON') {
      return false;
    } else if (this.actions.has(key)) {
      if (!event.repeat) this.actions.get(key)();
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  }

  _keys(actions) {
    const hints = [];
    if (this.view !== 'history') hints.push(['j/k ↑/↓', '移动']);
    for (const [key, label, run] of actions) {
      this.actions.set(key.toLowerCase(), run);
      hints.push([key, label, () => { this.focus(); run(); }]);
    }
    hints.push(['Esc', '返回', () => this._returnToStage()]);
    keyHints(this.footer, hints);
  }

  _returnToStage() {
    this.store.setProjection('stage');
    this.root.previousElementSibling?.focus({preventScroll: true});
  }

  _quote(token) {
    if (!token) return;
    this._returnToStage();
    this.onQuoteToken?.(token);
  }

  _command(command) {
    this.store.executeSlashCommand(command).then(result => {
      if (result?.text) this.store.emitChange('toast', {level: result.ok === false ? 'warn' : 'info', text: result.text});
    }).catch(error => this.store.emitChange('toast', {level: 'error', text: error.message}));
  }

  _row(parent, {id, alias, className = '', cells, enter, quote, detail}) {
    const row = el('div', `v2-tui-row ${className}`.trim());
    const index = this.rows.length;
    this.rows.push({id, alias, element: row, enter, quote, detail});
    row.append(cursor(), ...cells);
    row.onclick = () => { this.focus(); this._select(index); };
    row.ondblclick = () => enter?.();
    parent.append(row);
    return row;
  }

  _select(index, scroll) {
    if (!this.rows.length) return;
    index = Math.max(0, Math.min(index, this.rows.length - 1));
    if (index === this.active) return;
    this.rows[this.active]?.element.removeAttribute('aria-current');
    const row = this.rows[index];
    this.active = index;
    this.selection.set(this.view, row.id);
    row.element.setAttribute('aria-current', 'true');
    row.detail?.();
    if (scroll) row.element.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }

  _renderGraph() {
    const {project} = this.store;
    const scheme = project.purposeScheme;
    const status = projectSchemeStatus(project, {limit: 1});
    const execution = status.dataset?.execution;
    const fp = status.schemeFingerprint;
    const count = execution ? `${execution.processed}/${execution.total}` : `${status.execution.completedNodeCount}/${status.execution.nodeCount}`;
    const faults = execution?.counts?.execution?.FAULT ?? Number(['FAULT', 'FAILED', 'TIMEOUT'].includes(status.execution.status));
    const title = scheme?.presentation?.title || scheme?.title || this.store.projectTitle;
    this.titleEl.textContent = `GRAPH · ${title || '—'} · fp:${fp?.slice(0, 12) || '—'} · ${count} · ${faults} FAULT`;
    const actions = [
      ['f', '适屏', () => this.flowchart?.fit()],
      ['0', '1:1', () => this.flowchart?.actualSize()],
      ['c', '源码', () => this._toggleGraphCode()],
      ['e', '公式解释', () => this._explainActiveNode()],
      ['Enter', '检视', () => this.rows[this.active]?.enter?.()],
      ['q', '引用到终端', () => this._quote(this.rows[this.active]?.quote)],
    ];
    const hints = [['j/k/方向键', '选节点'], ['滚轮/拖曳', '缩放平移']];
    this.flowchart = null;
    for (const [key, label, run] of actions) {
      this.actions.set(key.toLowerCase(), run);
      hints.push([key, label, () => { this.focus(); run(); }]);
    }
    keyHints(this.footer, [...hints, ['Esc', '返回', () => this._returnToStage()]]);

    const {nodes, edges, executionId, unitId} = graphData(project);
    if (!nodes.length) {
      this.body.append(el('div', 'v2-tui-empty', '尚无方案算子图'));
      return;
    }
    const declared = new Map((scheme?.operatorGraph?.nodes || []).map(node => [node.id, node]));
    const layout = layoutFlowchart(nodes, edges);
    const byId = new Map(nodes.map(node => [node.id, node]));
    const unit = project.data.datasetExecutions?.find(entry => entry.id === executionId)?.units?.find(row => row.unitId === unitId);
    const sourceIds = nodes.filter(node => node.kind === 'source').flatMap(node => node.imageIds || []);
    const inputCount = nodes.filter(node => node.kind === 'source').length;
    const bindings = edge => {
      const source = byId.get(edge.from), target = byId.get(edge.to);
      if (!source || !target) return [];
      const inputs = declared.get(target.schemeNodeId)?.inputs;
      const ports = Object.entries(inputs || {}).filter(([, input]) => source.schemeNodeId && input?.nodeId === source.schemeNodeId);
      if (edge.metric) return [`${edge.metric} ← ${source.schemeNodeId}.${edge.path}`];
      if (ports.length) return ports.map(([slot, input]) => `${target.schemeNodeId}.${slot} ← ${source.schemeNodeId}.${input.artifactId}`);
      return [edge.label || `${target.schemeNodeId || target.id} ← ${source.schemeNodeId || source.id}`];
    };
    this.rows = layout.items.map(({node, number}, index) => {
      const id = node.schemeNodeId || node.id;
      const definition = declared.get(id) || node;
      const outputs = definition.expected_outputs || definition.expectedOutputs || definition.outputs;
      const [glyph, tone] = graphMark(node);
      const duration = Number.isFinite(node.durationMs) ? `${node.timingPrevious ? '~' : ''}${node.durationMs.toFixed(1)} ms` : '';
      const hit = node.kind === 'category' && node.executed ? `HIT${node.judgement ? ` · ${node.judgement}` : ''}` : '';
      const status = node.status || 'DECLARED';
      let title = node.title || id;
      if (node.kind === 'source') {
        const image = project.data.images?.find(record => node.imageIds?.includes(record.id));
        const name = image?.name || (!unitId && inputCount === 1 ? this.store.activeImage()?.name : null);
        title = name ? `待检原图 · ${name}` : title.replace(/^(待检图|INPUT)/u, '待检原图');
      }
      const inspectLabel = number ? `${number} ${title}` : title;
      const label = [node.kind === 'source' ? `INPUT · ${inspectLabel}` : inspectLabel, status, duration, hit].filter(Boolean).join(' · ');
      return {
        id, alias: node.id, label, title, glyph, tone, duration, hit,
        select: () => { this.focus(); this._select(index); },
        enter: () => {
          if (declared.has(id) && !node.boundary) {
            this.store.setActiveStep(id);
            this._returnToStage();
          } else if (node.kind === 'source') {
            const selected = this.store.activeImage()?.id;
            if (node.imageIds?.length && !node.imageIds.includes(selected)) this.store.selectImage(node.imageIds[0]);
            this.store.setActiveStep(null);
            this._returnToStage();
          } else {
            this._inspectNode(node, inspectLabel, unit, sourceIds);
          }
        },
        quote: formatQuoteToken({kind: 'node', id}),
        detail: () => {
          const ports = (direction, slots, key) => {
            const names = slotNames(slots);
            const links = [...new Set(edges.filter(edge => edge[key] === node.id).flatMap(bindings))];
            return `${direction}  ${[names === '—' ? '' : names, ...links].filter(Boolean).join(' · ') || '—'}`;
          };
          const activeImg = this.store.activeImage();
          const stepView = activeImg && declared.has(id) ? this.store.getStepViewForImage(activeImg.id, id) : null;
          const activeRun = stepView?.run || node.run || null;
          const hasCode = Boolean(definition.code);

          // Top summary header + Layer 3 & Agent triggers
          const headBar = el('div', 'v2-node-detail-head');
          const runDur = Number.isFinite(activeRun?.durationMs) ? `${activeRun.durationMs.toFixed(1)} ms` : duration;
          headBar.append(cell([id, definition.kind || node.kind, status, runDur].filter(Boolean).join('  │  ')));
          const headBtns = el('div', 'v2-node-detail-actions');
          if (hasCode) {
            const codeBtn = el('button', 'v2-tui-hint', this.graphCodeOpen ? '收起源码 (c)' : `查看源码 (${definition.code.split('\n').length}行 · c)`);
            codeBtn.type = 'button';
            codeBtn.classList.toggle('is-active', this.graphCodeOpen);
            codeBtn.onclick = () => this._toggleGraphCode();
            headBtns.append(codeBtn);
            if (this.graphCodeOpen) {
              const copyBtn = el('button', 'v2-tui-hint', '复制代码');
              copyBtn.type = 'button';
              copyBtn.onclick = () => navigator.clipboard?.writeText(definition.code).then(() =>
                this.store.emitChange('toast', {level: 'info', text: `已复制节点 ${id} 源码`}));
              headBtns.append(copyBtn);
            }
          }
          if (declared.has(id)) {
            const explainBtn = el('button', 'v2-tui-hint v2-hint-accent', 'Agent 公式解释 (e)');
            explainBtn.type = 'button';
            explainBtn.onclick = () => this._explainActiveNode();
            headBtns.append(explainBtn);
          }
          headBar.append(headBtns);

          const portLine = el('div', 'v2-flow-svg-ports');
          portLine.append(cell(ports('IN', definition.inputs, 'to')), cell(ports('OUT', outputs, 'from')));

          // Layer 1 + Layer 2 side-by-side grid (Principle/Params vs Current-Image Measurements)
          const layers = el('div', 'v2-node-layers');

          // Layer 1: Principle + Boundaries + Parameters
          const l1 = el('section', 'v2-node-layer');
          l1.append(el('div', 'v2-node-layer-title', 'L1 检测逻辑与参数阈值'));
          const docText = extractDocText(definition.documentation || node.documentation) || definition.description || node.reason || '';
          if (docText) {
            const docEl = el('div', 'v2-node-doc', docText);
            l1.append(docEl);
          }
          const boundaries = (definition.justification?.boundaries || []).map(b => b.condition).filter(Boolean);
          if (boundaries.length) {
            const bEl = el('div', 'v2-node-boundaries', `边界前提：${boundaries.join('；')}`);
            l1.append(bEl);
          }
          const paramPairs = flattenParams(definition.parameters);
          if (paramPairs.length) {
            const kv = el('div', 'v2-node-kv');
            for (const [k, v] of paramPairs) {
              const chip = el('span', 'v2-kv-chip');
              chip.append(el('span', 'v2-kv-k', k), el('span', 'v2-kv-v', v));
              kv.append(chip);
            }
            l1.append(kv);
          } else if (!docText && !boundaries.length) {
            l1.append(el('div', 'v2-tui-muted', node.details?.[0]?.join(' · ') || '—'));
          }
          layers.append(l1);

          // Layer 2: Active image measured values & boundary checks
          if (declared.has(id)) {
            const l2 = el('section', 'v2-node-layer');
            l2.append(el('div', 'v2-node-layer-title', `L2 本图实测对照 · ${activeImg?.name || '无活动图'}`));
            const {metrics, checks} = extractRunMetrics(activeRun);
            if (metrics.length || checks.length) {
              if (metrics.length) {
                const kv = el('div', 'v2-node-kv');
                for (const [k, v] of metrics) {
                  const chip = el('span', 'v2-kv-chip v2-kv-measured');
                  chip.append(el('span', 'v2-kv-k', k), el('span', 'v2-kv-v', v));
                  kv.append(chip);
                }
                l2.append(kv);
              }
              if (checks.length) {
                const checkRow = el('div', 'v2-node-checks');
                for (const chk of checks) {
                  const badge = el('span', 'v2-check-badge', `${chk.id}: ${chk.status}`);
                  badge.dataset.status = chk.status || '';
                  if (chk.threshold) badge.title = typeof chk.threshold === 'string' ? chk.threshold : JSON.stringify(chk.threshold);
                  checkRow.append(badge);
                }
                l2.append(checkRow);
              }
            } else {
              l2.append(el('div', 'v2-tui-muted', '当前图暂无此节点实算数据（按 Enter 查看步骤图或点击 ▶ 运行本图）'));
            }
            layers.append(l2);
          }

          const children = [headBar, portLine, layers];
          // Layer 3: Read-only numbered execution source (collapsed by default, press c)
          if (this.graphCodeOpen && hasCode) {
            const l3 = el('section', 'v2-node-layer v2-node-code-layer');
            l3.append(el('div', 'v2-node-layer-title', 'L3 真实执行源码（只读真值）'), buildNumberedCode(definition.code));
            children.push(l3);
          }
          this.detail.classList.toggle('is-code-open', Boolean(this.graphCodeOpen && hasCode));
          this.detail.hidden = false;
          this.detail.replaceChildren(...children);
        },
      };
    });
    this.flowchart = mountFlowchart(this.body, layout, this.rows);
  }

  _toggleGraphCode() {
    if (this.view !== 'graph') return;
    this.graphCodeOpen = !this.graphCodeOpen;
    this.rows[this.active]?.detail?.();
  }

  _explainActiveNode() {
    const row = this.rows[this.active];
    const built = this.store.buildExplainNodePrompt(row?.id || '');
    if (!built) {
      this.store.emitChange('toast', {level: 'warn', text: '请选择一个算子节点以请求公式解释'});
      return;
    }
    this._returnToStage();
    this.onExplainNode?.(built);
  }

  async _inspectNode(node, label, unit, sourceIds) {
    const {project} = this.store;
    let run = node.run || project.data.algorithmRuns?.find(record => record.runId === node.runId);
    const images = node.imageIds || run?.workpieceUnit?.imageIds || run?.sourceBinding?.images?.map(image => image.imageId) || unit?.imageIds || sourceIds;
    const activeId = this.store.activeImage()?.id;
    const imageId = images.includes(activeId) ? activeId : images[0] || run?.sourceBinding?.imageId;
    this._returnToStage();
    if (imageId && imageId !== activeId) this.store.selectImage(imageId, {fromUser: true});

    const preview = el('aside', 'v2-tui-node-preview');
    preview.setAttribute('aria-label', '节点输出');
    const status = el('div', 'v2-tui-node-preview-status');
    const close = el('button', 'v2-tui-hint', 'Esc 关闭');
    close.type = 'button';
    close.onclick = () => this._closeNodePreview();
    status.append(cell(`${label} · ${node.status || 'DECLARED'}`), close);
    const content = el('div', 'v2-tui-node-preview-content');
    preview.append(status, content);
    this.root.after(preview);
    this.nodePreview = preview;
    const note = text => content.replaceChildren(cell(text, 'v2-tui-muted'));
    const reference = unit?.recordRef;
    const records = reference && node.schemeNodeId && isTauri() ? createInspectionRecords(invoke) : null;
    try {
      let artifacts = node.artifacts?.length ? node.artifacts : run?.artifacts || [];
      if (!artifacts.length && records) {
        note('正在读取工件记录…');
        const saved = await records.read(reference);
        if (this.nodePreview !== preview) return;
        if (saved.record?.unitId !== unit.unitId) throw Error('已存档记录与当前工件不符');
        run = saved.runs?.find(record => record.schemeNodeId === node.schemeNodeId && unit.runIds?.includes(record.runId));
        artifacts = run?.artifacts || [];
      }
      const images = artifacts.filter(item => item.type === 'image' && (item.dataURL || item.dataUrl || (records && item.pixelRetention !== 'metadata-only')));
      const artifact = images.find(item => ['result', 'final', 'output'].includes(item.role || item.outputRole)) || images[0];
      if (!artifact) {
        const fields = slotNames(node.outputs || run?.result);
        note(fields !== '—' ? `OUT  ${fields}` : node.reason || node.details?.[0]?.join(' · ') || '本节点没有可显示的图像输出');
        return;
      }
      let url = artifact.dataURL || artifact.dataUrl;
      if (!url && run) {
        note('正在读取节点输出…');
        const loaded = await records.artifact({...reference, runId: run.runId, artifactId: artifact.id});
        if (this.nodePreview !== preview) return;
        url = loaded?.dataURL || loaded?.dataUrl;
      }
      if (!url) throw Error('节点图像像素不可用');
      const image = el('img', '');
      image.src = url;
      image.alt = artifact.label || artifact.id;
      content.replaceChildren(image, cell(image.alt, 'v2-tui-muted'));
    } catch (error) {
      if (this.nodePreview === preview) note(error.message);
    }
  }

  _closeNodePreview() {
    this.nodePreview?.remove();
    this.nodePreview = null;
  }

  _renderOntology() {
    const ex = this.store.ontologyExceptions();
    const {current} = understandingState(this.store.project);
    const content = current?.content;
    const entries = understandingEntries(content);
    const goal = content?.goal?.summary || content?.goal || content?.purpose;
    this.titleEl.textContent = `ONTOLOGY  rev.${ex.revision}  ${ex.auditStatus}  │  CONFLICT ${ex.conflict} · UNSETTLED ${ex.unsettled} · UNVERIFIED ${ex.unverified}`;
    this._keys([
      ['Enter', '展开', () => this.rows[this.active]?.enter?.()],
      ['q', '引用到终端', () => this._quote(this.rows[this.active]?.quote)],
      ['d', '/define', () => {
        this._command('/define');
        this._quote('请先调用 get_ontology 核对当前未决项与真实图像样本，补充完整后提交提案。');
      }],
    ]);
    const ledger = el('div', 'v2-tui-ledger');
    this.body.append(ledger);
    if (typeof goal === 'string' && goal) ledger.append(cell(goal, 'v2-tui-goal'));
    const defects = content?.defects ?? (this.store.project.purposeScheme?.classificationSpec?.categories || []).map(item => ({...item, kind: 'defects'}));
    const sections = [
      ['§1 OBJECTS', entries.filter(item => ['objects', 'relations', 'conditions', 'nuisanceFactors'].includes(item.kind))],
      ['§2 DEFECTS', defects.map(item => ({...item, kind: 'defects'}))],
      ['§3 QUANTITIES', entries.filter(item => item.kind === 'quantities')],
      ['§4 OPEN QUESTIONS', entries.filter(item => item.kind === 'questions' || item.state === 'unresolved')],
    ];
    for (const [heading, items] of sections) {
      const section = el('section', 'v2-tui-ontology-section');
      section.append(el('h3', 'v2-tui-rule', heading));
      if (!items.length) section.append(el('div', 'v2-tui-muted', '—'));
      for (const item of items) {
        const name = item.name || item.label || item.id;
        const description = item.description || item.summary || item.text || item.criterion || item.meaning || item.threshold || '—';
        const summary = cell(description);
        this._row(section, {
          id: `${heading}:${item.id || name}`,
          className: 'v2-tui-ontology-row',
          cells: [mark(...ontologyMark(item)), cell(name), cell(item.unit || item.quality || item.severity || '—', 'v2-tui-muted'), summary],
          enter: () => summary.classList.toggle('v2-tui-expanded'),
          quote: `本体 · ${name}${item.id ? ` [${item.id}]` : ''}${description === '—' ? '' : ` · ${description}`}`,
        });
      }
      ledger.append(section);
    }
  }

  _renderMatrix() {
    const {project} = this.store;
    const summary = this.store.getDatasetSummary();
    const executions = project.data.datasetExecutions || [];
    const execution = executions.find(item => item.id === summary.executionId);
    const rows = [...(execution?.units || [])];
    if (!execution) {
      for (const {imageId} of project.data.purposeAcceptance?.judgement?.images || []) {
        const verdict = this.store.getImageVerdict(imageId);
        if (verdict) rows.push({imageId, categoryId: verdict.categoryId, regression: verdict.regressionStatus});
      }
    }
    const represented = new Set(rows.flatMap(row => row.imageIds || [row.imageId]));
    for (const entry of executions.slice().reverse()) {
      if (entry.inspectionScope !== 'current' || entry === execution) continue;
      for (const row of entry.units || []) {
        const ids = row.imageIds || [row.imageId];
        if (ids.some(id => represented.has(id))) continue;
        rows.push(row);
        for (const id of ids) represented.add(id);
      }
    }
    const images = new Map((project.data.images || []).map(image => [image.id, image]));
    const categories = new Map((project.purposeScheme?.classificationSpec?.categories || []).map(category => [category.id, category.title || category.label || category.id]));
    const records = rows.map((row, index) => {
      const imageId = row.imageId || row.imageIds?.[0];
      const image = images.get(imageId);
      const name = image?.name || row.imageName || imageId || row.unitId || '—';
      const categoryId = row.categoryId || row.result?.categoryId || row.classification?.categoryId || (typeof row.classification === 'string' ? row.classification : null);
      const categoryIds = row.categoryIds || row.result?.categoryIds || row.classification?.categoryIds || (categoryId ? [categoryId] : []);
      const regression = (typeof row.regression === 'string' ? row.regression : row.regression?.status) || 'UNLABELLED';
      const outcome = row.execution === 'FAULT' || row.execution?.status === 'FAULT' || row.finalExit === 'FAULT' ? 'FAULT' : regression;
      return {id: row.unitId || imageId || index, index, imageId, name, categoryIds, outcome};
    });
    const present = new Set(records.flatMap(record => record.categoryIds));
    const filters = [['all', 'ALL'], ['mismatch', 'MISMATCH'], ['fault', 'FAULT'], ...[...present].map(id => [`category:${id}`, categories.get(id) || id])];
    if (!filters.some(([id]) => id === this.matrixFilter)) this.matrixFilter = 'all';
    const filterIndex = filters.findIndex(([id]) => id === this.matrixFilter);
    const setFilter = id => {
      this.matrixFilter = id;
      this.body.scrollTop = 0;
      this.render();
      this.focus();
    };
    const {processed, total, matched, mismatched, faults} = summary;
    this.titleEl.textContent = `MATRIX  ${processed}/${total}  │  MATCH ${matched} · MISMATCH ${mismatched} · FAULT ${faults}  │  FILTER: [${filters[filterIndex][1]}]`;
    this._keys([
      ['Enter', '跳转', () => this.rows[this.active]?.enter?.()],
      ['q', '引用到终端', () => this._quote(this.rows[this.active]?.quote)],
      ['f', '筛选', () => setFilter(filters[(filterIndex + 1) % filters.length][0])],
      ['r', '全图集回归', () => this._command('/batch')],
    ]);

    const matrix = el('div', 'v2-tui-matrix');
    const header = el('div', 'v2-tui-matrix-header');
    const tabs = el('nav', 'v2-tui-filters');
    tabs.setAttribute('aria-label', '矩阵筛选');
    for (const [id, label] of filters) {
      const tab = el('button', 'v2-tui-hint', id === this.matrixFilter ? `[${label}]` : label);
      tab.type = 'button';
      tab.setAttribute('aria-pressed', String(id === this.matrixFilter));
      tab.onclick = () => setFilter(id);
      tabs.append(tab);
    }
    const columns = el('div', 'v2-tui-matrix-row v2-tui-matrix-columns');
    columns.append(...['', '#', 'WORKPIECE', 'PREDICTION', 'STATUS'].map(label => cell(label)));
    header.append(tabs, columns);
    matrix.append(header);
    for (const record of records) {
      const {id, index, imageId, name, categoryIds, outcome} = record;
      const filter = this.matrixFilter;
      if (filter !== 'all' && filter !== outcome.toLowerCase() && !categoryIds.some(id => filter === `category:${id}`)) continue;
      const tone = outcome === 'MATCH' ? 'ok' : ['FAULT', 'MISMATCH'].includes(outcome) ? 'error' : 'muted';
      const result = cell(outcome);
      result.dataset.tone = tone;
      this._row(matrix, {
        id, alias: imageId,
        className: 'v2-tui-matrix-row',
        cells: [cell(String(index + 1), 'v2-tui-muted'), cell(name), cell(categoryIds.map(id => categories.get(id) || id).join('、') || '—'), result],
        enter: imageId && (() => {
          this.store.selectImage(imageId, {fromUser: true});
          this._returnToStage();
        }),
        quote: imageId || name !== '—' ? formatQuoteToken({kind: 'img', imageName: name, id: imageId}) : null,
      });
    }
    if (!this.rows.length) matrix.append(el('div', 'v2-tui-empty', records.length ? '此筛选无记录' : '尚无集算记录 · r 执行 /batch'));
    this.body.append(matrix);
  }

  _renderHistory() {
    const status = projectSchemeStatus(this.store.project, {limit: 1});
    this.titleEl.textContent = 'ACCEPTANCE  │  WORKSPACE';
    this._keys([
      ['s', '保存', () => this._command('/save')],
      ['c', '压缩工作区', () => this._command('/gc')],
      ['r', '全图集回归', () => this._command('/batch')],
    ]);
    const frame = el('dl', 'v2-tui-workspace');
    for (const [label, value] of [
      ['DELIVERY', status.delivery?.label || status.label || '—'],
      ['SCHEME FP', status.schemeFingerprint || '—'],
      ['COMPILATION', status.compilation?.status || '—'],
      ['RELEASE', status.release?.label || '未发布'],
      ['WORKSPACE', this.store.projectPath || '尚未保存'],
      ['IMAGES', (this.store.project.data.images || []).length],
    ]) {
      frame.append(el('dt', '', label), el('dd', '', value));
    }
    this.body.append(frame);
  }
}

// AgentCV slash commands accepted by the palette without their own catalog entry.
const PALETTE_LOCAL_COMMANDS = new Set([
  '/new', '/stage', '/view', '/flow', '/onto', '/stats', '/acceptance',
  '/define', '/implement', '/verify', '/pin', '/unpin', '/focus', '/cv-help',
  '/next', '/stop', '/explain', '/keys',
]);

export class CommandPalette {
  constructor({store, onFocusTerminal, onOpenExternalGhostty, onToggleFilmstrip, onRunTerminalCommand}) {
    this.store = store;
    this.onFocusTerminal = onFocusTerminal;
    this.onOpenExternalGhostty = onOpenExternalGhostty;
    this.onToggleFilmstrip = onToggleFilmstrip;
    this.onRunTerminalCommand = onRunTerminalCommand;

    this.backdrop = el('div', 'v2-palette-backdrop');
    this.backdrop.hidden = true;

    this.box = el('div', 'v2-palette');
    this.box.setAttribute('role', 'dialog');
    this.box.setAttribute('aria-label', '命令板');
    this.box.setAttribute('aria-modal', 'true');
    const prompt = el('label', 'v2-palette-prompt');
    const prefix = el('span', '', '>');
    prefix.setAttribute('aria-hidden', 'true');
    this.input = el('input', 'v2-palette-input');
    this.input.setAttribute('role', 'combobox');
    this.input.setAttribute('aria-label', '指令或图像名称');
    this.input.setAttribute('aria-controls', 'v2-palette-results');
    this.input.setAttribute('aria-autocomplete', 'list');
    this.input.setAttribute('aria-expanded', 'false');
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.placeholder = '指令或图像名称';
    prompt.append(prefix, this.input);
    this.list = el('div', 'v2-palette-list');
    this.list.id = 'v2-palette-results';
    this.list.setAttribute('role', 'listbox');
    const footer = el('footer', 'v2-tui-footer');
    keyHints(footer, [['↑/↓', '移动'], ['Enter', '执行', () => this._execute()], ['Esc', '返回', () => this.close()]]);
    this.box.append(prompt, this.list, footer);
    this.backdrop.append(this.box);

    this.items = [];
    this.selectedIdx = 0;

    this.backdrop.onclick = e => { if (e.target === this.backdrop) this.close(); };
    this.input.oninput = () => this._refresh();
    this.box.onkeydown = event => {
      if (event.isComposing || this.store.activity.composition || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') this.close();
      else if (event.key === 'ArrowDown') this._select(this.selectedIdx + 1);
      else if (event.key === 'ArrowUp') this._select(this.selectedIdx - 1);
      else if (event.key === 'Enter' && event.target === this.input) this._execute();
      else return;
      event.preventDefault();
    };
  }

  open() {
    if (this.isOpen()) return;
    this.previousFocus = document.activeElement;
    this.backdrop.hidden = false;
    this.store.activity.pickerOpen = true;
    this.input.setAttribute('aria-expanded', 'true');
    this.input.value = '';
    this.selectedIdx = 0;
    this._refresh();
    this.input.focus();
  }

  close() {
    this.backdrop.hidden = true;
    this.store.activity.pickerOpen = false;
    this.input.setAttribute('aria-expanded', 'false');
    this.previousFocus?.focus({preventScroll: true});
  }

  isOpen() {
    return !this.backdrop.hidden;
  }

  _catalog() {
    const cmds = [
      {title: '/open 打开 .agentcv 项目', hint: 'CLI', run: () => this.store.executeSlashCommand('/open')},
      {title: '/new-project 新建空白项目', hint: 'CLI', run: () => this.store.executeSlashCommand('/new-project')},
      {title: '/save 保存当前工作区', hint: '⌘S', run: () => this.store.executeSlashCommand('/save')},
      {title: '/run 本图实算（原图+矢量）', hint: 'Python/Rust', run: () => this.store.executeSlashCommand('/run')},
      {title: '/next 切换到下一张原图并实算', hint: 'Python/Rust', run: () => this.store.executeSlashCommand('/next')},
      {title: '/batch 连续运行全图集', hint: 'Python/Rust', run: () => this.store.executeSlashCommand('/batch')},
      {title: '/explain 让 Agent 用公式解释算子节点', hint: 'Agent', run: () => this.store.executeSlashCommand('/explain')},
      {title: '/keys 显隐画布快捷键速查栏', hint: '?', run: () => this.store.executeSlashCommand('/keys')},
      {title: '/graph 展开方案流程图', hint: '⌘G', run: () => this.store.setProjection('graph')},
      {title: '/ontology 展开项目本体规格', hint: '⌘O', run: () => this.store.setProjection('ontology')},
      {title: '/matrix 展开全图集实算矩阵', hint: '⌘4', run: () => this.store.setProjection('matrix')},
      {title: '/history 展开验收与版本历史', hint: '⌘5', run: () => this.store.setProjection('history')},
      {title: '/gc 清理孤儿资产并压缩工作区', hint: 'Storage', run: () => this.store.executeSlashCommand('/gc')},
      {title: '显隐样本胶片条', hint: '⌘B', run: () => this.onToggleFilmstrip?.()},
      {title: '在外部 Ghostty.app 打开当前会话', hint: 'Ghostty', run: () => this.onOpenExternalGhostty?.()},
      {title: '聚焦 Ghostty 终端', hint: '⌘J', run: () => this.onFocusTerminal?.()},
    ];
    for (const img of (this.store.project.data?.images || []).slice(0, 60)) {
      cmds.push({
        title: `图像 · ${img.name}`,
        hint: '跳转',
        run: () => {
          this.store.selectImage(img.id, {fromUser: true});
          this.store.setProjection('stage');
        },
      });
    }
    return cmds;
  }

  _refresh() {
    const q = this.input.value.trim().toLowerCase();
    const all = this._catalog();
    this.items = q ? all.filter(it => it.title.toLowerCase().includes(q) || it.hint.toLowerCase().includes(q)) : all.slice(0, 14);
    this.selectedIdx = 0;
    this._renderList();
    this.list.scrollTop = 0;
  }

  _renderList() {
    this.list.replaceChildren();
    this.options = this.items.map((item, index) => {
      const row = el('div', 'v2-palette-item');
      row.id = `v2-palette-option-${index}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      row.append(cursor(), cell(item.title), el('kbd', '', item.hint));
      row.onclick = () => this._execute(item);
      this.list.append(row);
      return row;
    });
    if (!this.options.length) this.list.append(el('div', 'v2-tui-empty', '无匹配指令'));
    this._select(0);
  }

  _select(index) {
    const count = this.options.length;
    if (!count) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    this.options[this.selectedIdx]?.setAttribute('aria-selected', 'false');
    this.selectedIdx = (index + count) % count;
    const row = this.options[this.selectedIdx];
    row.setAttribute('aria-selected', 'true');
    this.input.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({block: 'nearest'});
  }

  async _execute(clicked) {
    const raw = this.input.value;
    const query = raw.trim();
    const selected = clicked || this.items[this.selectedIdx];
    const command = query.toLowerCase().split(/\s+/, 1)[0];
    const local = command.startsWith('/') && (
      PALETTE_LOCAL_COMMANDS.has(command) || this._catalog().some(item => item.title.split(' ', 1)[0] === command)
    );
    const completesCommand = selected?.title.split(' ', 1)[0].startsWith(command);
    const runRaw = !clicked && command.startsWith('/') && (local || !completesCommand || /\s/.test(query));
    if (!runRaw && !selected) return;
    this.close();
    try {
      const run = runRaw
        ? (local ? this.store.executeSlashCommand(query) : this.onRunTerminalCommand(raw))
        : selected.run();
      const result = await run;
      if (result?.text) this.store.emitChange('toast', {level: result.ok === false ? 'warn' : 'info', text: result.text});
    } catch (error) {
      this.store.emitChange('toast', {level: 'error', text: error.message});
    }
  }
}
