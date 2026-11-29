/**
 * AgentCV v2 On-Demand Full-Stage Projections (0% default chrome).
 *
 * - ⌘G / ⌘2: Flowchart DAG (dynamically imports `program-flow-map.js` + `elkjs` ONLY when opened!)
 * - ⌘O / ⌘3: Swiss-style Ontology Spec (exceptions first, clickable @roi exemplars)
 * - ⌘4: Dataset Matrix & Statistics (sortable per-workpiece accuracy & regression table)
 * - ⌘5: Acceptance & Revision History
 * - ⌘K: Command Palette (replaces all legacy top-bar CRUD buttons and dialogs)
 */

import {projectSchemeStatus} from '../purpose-project-status.js';
import {buildCurrentSchemeFlow} from '../current-scheme-flow.js';
import {understandingState, understandingEntries} from '../project-understanding.js';
import {formatQuoteToken} from './visual-ref-protocol.js';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export class ProjectionHost {
  constructor({store, onQuoteToken}) {
    this.store = store;
    this.onQuoteToken = onQuoteToken;

    this.root = el('section', 'v2-projection');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', '按需全屏视图');

    this.header = el('header', 'v2-proj-head');
    this.titleEl = el('strong', 'v2-proj-title');
    this.actionsEl = el('div', 'v2-proj-actions');
    const closeBtn = el('button', 'v2-proj-close', 'Esc 返回画布');
    closeBtn.type = 'button';
    closeBtn.onclick = () => this.store.setProjection('stage');
    this.header.append(this.titleEl, this.actionsEl, closeBtn);

    this.body = el('div', 'v2-proj-body');
    this.root.append(this.header, this.body);

    this.flowMap = null;
    this.selectedNodeId = null;

    this.store.addEventListener('projection-changed', () => this.render());
    this.store.addEventListener('project-loaded', () => { if (!this.root.hidden) this.render(); });
    this.store.addEventListener('run-completed', () => { if (!this.root.hidden) this.render(); });
  }

  async render() {
    const view = this.store.projection;
    this.root.hidden = view === 'stage';
    if (this.root.hidden) {
      this.flowMap?.destroy?.();
      this.flowMap = null;
      return;
    }

    this.actionsEl.replaceChildren();
    this.body.replaceChildren();

    if (view === 'graph') await this._renderGraph();
    else if (view === 'ontology') this._renderOntology();
    else if (view === 'matrix') this._renderMatrix();
    else if (view === 'history') this._renderHistory();
  }

  async _renderGraph() {
    this.titleEl.textContent = '方案流程图 · ⌘G';
    const scheme = this.store.project.purposeScheme;
    const nodes = scheme?.operatorGraph?.nodes || [];
    const edges = scheme?.operatorGraph?.edges || [];

    const quoteBtn = el('button', 'v2-proj-btn', 'Q 引用选中节点到终端');
    quoteBtn.type = 'button';
    quoteBtn.onclick = () => {
      const target = this.selectedNodeId || nodes[0]?.id;
      if (!target) return;
      this.onQuoteToken?.(formatQuoteToken({kind: 'node', id: target}));
      this.store.setProjection('stage');
    };
    this.actionsEl.append(quoteBtn);

    if (!nodes.length) {
      this.body.append(el('div', 'v2-proj-empty', '当前项目尚无可执行算子图；可在右侧 Ghostty 终端让 Agent 建立检测方案。'));
      return;
    }

    const layoutWrap = el('div', 'v2-graph-wrap');
    const mapHost = el('div', 'v2-graph-canvas');
    const inspector = el('aside', 'v2-graph-inspector');
    layoutWrap.append(mapHost, inspector);
    this.body.append(layoutWrap);

    const updateInspector = nodeId => {
      this.selectedNodeId = nodeId;
      const node = nodes.find(n => n.id === nodeId) || nodes[0];
      inspector.replaceChildren();
      if (!node) return;
      inspector.append(
        el('div', 'v2-spec-kicker', '选中算子节点'),
        el('h3', 'v2-spec-h3', node.title || node.id),
        el('p', 'v2-spec-mono', `ID: ${node.id} · 类型: ${node.kind || 'procedure'}`),
      );
      if (node.documentation?.summary || node.description) {
        inspector.append(el('p', 'v2-spec-text', node.documentation?.summary || node.description));
      }
      const btnRow = el('div', 'v2-spec-row');
      const inspectBtn = el('button', 'v2-proj-btn v2-proj-btn-primary', '回到画布检视输出');
      inspectBtn.type = 'button';
      inspectBtn.onclick = () => this.store.setProjection('stage');
      const qBtn = el('button', 'v2-proj-btn', `引用 @node:${node.id}`);
      qBtn.type = 'button';
      qBtn.onclick = () => {
        this.onQuoteToken?.(`@node:${node.id}`);
        this.store.setProjection('stage');
      };
      btnRow.append(inspectBtn, qBtn);
      inspector.append(btnRow);
    };

    updateInspector(this.store.projectionFilter || nodes[0]?.id);

    // Lazy-load ProgramFlowMap + ELK ONLY when ⌘G is actually opened!
    try {
      const {ProgramFlowMap} = await import('../program-flow-map.js');
      const canonical = buildCurrentSchemeFlow(this.store.project);
      this.flowMap = new ProgramFlowMap({
        onSelect: id => updateInspector(id),
      });
      mapHost.append(this.flowMap.element);
      if (canonical?.available && canonical.flow) {
        await this.flowMap.update({flow: canonical.flow, selectedId: this.selectedNodeId, runId: canonical.key});
      } else {
        await this.flowMap.update({
          flow: {
            nodes: nodes.map(n => ({id: n.id, title: n.title || n.id, kind: n.kind || 'procedure', status: 'DECLARED'})),
            edges: edges.map((e, i) => ({id: e.id || `e-${i}`, from: e.from, to: e.to, kind: 'dependency'})),
            roots: nodes.filter(n => !edges.some(e => e.to === n.id)).map(n => n.id),
            diagnostics: [],
          },
          selectedId: this.selectedNodeId,
          runId: `scheme-${Date.now()}`,
        });
      }
    } catch (err) {
      mapHost.append(el('div', 'v2-proj-empty', `流程图渲染回退：${err.message}`));
    }
  }

  _renderOntology() {
    const ex = this.store.ontologyExceptions();
    const state = understandingState(this.store.project || {});
    const content = state.current?.content || {};
    this.titleEl.textContent = `项目本体规格 · 第 ${ex.revision} 版 · ⌘O`;

    const askBtn = el('button', 'v2-proj-btn', '在终端对齐未决项 (/define)');
    askBtn.type = 'button';
    askBtn.onclick = () => {
      this.store.executeSlashCommand('/define');
      this.onQuoteToken?.('请先调用 get_ontology 核对当前未决项与真实图像样本，补充完整后提交提案。');
      this.store.setProjection('stage');
    };
    this.actionsEl.append(askBtn);

    const doc = el('article', 'v2-swiss-doc');

    // Exception summary banner (Management by Exception)
    const banner = el('div', 'v2-swiss-banner');
    banner.innerHTML = `
      <div><small>冲突</small><strong>${ex.conflict}</strong></div>
      <div><small>待决</small><strong>${ex.unsettled}</strong></div>
      <div><small>未验</small><strong>${ex.unverified}</strong></div>
      <div><small>绑定状态</small><strong>${ex.auditStatus}</strong></div>
    `;
    doc.append(banner);

    // Goal
    if (content.goal?.summary || content.purpose) {
      const sec = el('section', 'v2-swiss-sec');
      sec.append(el('h3', '', '01 检测目标'), el('p', '', content.goal?.summary || content.purpose));
      doc.append(sec);
    }

    // Objects & relations
    const objects = content.objects || [];
    if (objects.length) {
      const sec = el('section', 'v2-swiss-sec');
      sec.append(el('h3', '', `02 对象与结构（${objects.length}）`));
      const tbl = el('table', 'v2-table');
      tbl.innerHTML = '<thead><tr><th>对象</th><th>说明</th><th>状态</th></tr></thead>';
      const tb = el('tbody');
      for (const o of objects) {
        const tr = el('tr');
        tr.append(el('td', 'v2-td-strong', o.name || o.id), el('td', '', o.description || o.meaning || '—'), el('td', 'v2-td-mono', o.state || 'settled'));
        tb.append(tr);
      }
      tbl.append(tb);
      sec.append(tbl);
      doc.append(sec);
    }

    // Defects / classification
    const defects = content.defects || this.store.project.purposeScheme?.classificationSpec?.categories || [];
    if (defects.length) {
      const sec = el('section', 'v2-swiss-sec');
      sec.append(el('h3', '', `03 缺陷分类与判定语义（${defects.length}）`));
      const tbl = el('table', 'v2-table');
      tbl.innerHTML = '<thead><tr><th>类别</th><th>品质</th><th>定义与依据</th></tr></thead>';
      const tb = el('tbody');
      for (const d of defects) {
        const tr = el('tr');
        tr.append(
          el('td', 'v2-td-strong', d.label || d.name || d.id),
          el('td', 'v2-td-mono', d.quality || d.severity || '—'),
          el('td', '', d.description || d.criterion || d.meaning || '—'),
        );
        tb.append(tr);
      }
      tbl.append(tb);
      sec.append(tbl);
      doc.append(sec);
    }

    // Physical quantities
    const quantities = content.quantities || [];
    if (quantities.length) {
      const sec = el('section', 'v2-swiss-sec');
      sec.append(el('h3', '', `04 物理量测门槛（${quantities.length}）`));
      const tbl = el('table', 'v2-table');
      tbl.innerHTML = '<thead><tr><th>量测</th><th>单位</th><th>门槛 / 依据</th></tr></thead>';
      const tb = el('tbody');
      for (const q of quantities) {
        const tr = el('tr');
        tr.append(el('td', 'v2-td-strong', q.name || q.id), el('td', 'v2-td-mono', q.unit || 'px'), el('td', '', q.threshold || q.description || '—'));
        tb.append(tr);
      }
      tbl.append(tb);
      sec.append(tbl);
      doc.append(sec);
    }

    // Unresolved / Questions
    const entries = understandingEntries(content).filter(e => e.state === 'unresolved' || e.kind === 'questions');
    if (entries.length) {
      const sec = el('section', 'v2-swiss-sec');
      sec.append(el('h3', '', `05 待决与未知（${entries.length}）`));
      const tbl = el('table', 'v2-table');
      tbl.innerHTML = '<thead><tr><th>事项</th><th>说明与待复核边界</th><th>状态</th></tr></thead>';
      const tb = el('tbody');
      for (const q of entries) {
        const tr = el('tr');
        tr.append(
          el('td', 'v2-td-strong', q.name || q.label || q.id || '待决项'),
          el('td', '', q.description || q.summary || q.text || '—'),
          el('td', 'v2-td-mono v2-spec-warn', q.state || 'unresolved'),
        );
        tb.append(tr);
      }
      tbl.append(tb);
      sec.append(tbl);
      doc.append(sec);
    }

    if (!objects.length && !defects.length && !quantities.length) {
      doc.append(el('div', 'v2-proj-empty', '当前项目尚未建立本体规格；可在右侧 Ghostty 终端使用 /define 与 Agent 共同整理。'));
    }

    this.body.append(doc);
  }

  _renderMatrix() {
    const status = projectSchemeStatus(this.store.project, {offset: 0, limit: 200});
    this.titleEl.textContent = '全图集实算矩阵与回归 · ⌘4';

    const runBtn = el('button', 'v2-proj-btn v2-proj-btn-primary', '执行全图集回归 (/batch)');
    runBtn.type = 'button';
    runBtn.onclick = () => this.store.runInspection('dataset');
    this.actionsEl.append(runBtn);

    const wrap = el('div', 'v2-swiss-doc');
    const reg = status.regression || {};
    const exec = status.dataset?.execution || {};

    const summary = el('div', 'v2-swiss-banner');
    summary.innerHTML = `
      <div><small>已处理</small><strong>${exec.processed ?? 0} / ${exec.total ?? (this.store.project.data.images || []).length}</strong></div>
      <div><small>人工相符</small><strong>${reg.passed ?? 0}</strong></div>
      <div><small>人工不符</small><strong>${reg.failed ?? 0}</strong></div>
      <div><small>执行故障</small><strong>${exec.counts?.execution?.FAULT ?? 0}</strong></div>
    `;
    wrap.append(summary);

    const rows = status.dataset?.rows || [];
    if (!rows.length) {
      wrap.append(el('div', 'v2-proj-empty', '尚无全图集实算记录；输入 /batch 或点击右上角执行回归。'));
      this.body.append(wrap);
      return;
    }

    const tbl = el('table', 'v2-table');
    tbl.innerHTML = '<thead><tr><th>工件图像</th><th>实算分类</th><th>回归状态</th><th>操作</th></tr></thead>';
    const tb = el('tbody');
    const imgs = this.store.project.data.images || [];
    const cats = this.store.project.purposeScheme?.classificationSpec?.categories || [];

    for (const row of rows) {
      const tr = el('tr');
      const imgId = row.imageId || row.imageIds?.[0];
      const img = imgs.find(i => i.id === imgId);
      const name = img?.name || row.imageName || row.unitId || '—';
      const catIds = row.categoryIds || row.result?.categoryIds || (row.classification ? [row.classification] : []);
      const catText = catIds.map(id => cats.find(c => c.id === id)?.label || id).join('、') || '—';
      const regState = typeof row.regression === 'string' ? row.regression : row.regression?.status || 'UNLABELLED';

      const actCell = el('td');
      const openBtn = el('button', 'v2-proj-btn', '检视');
      openBtn.type = 'button';
      openBtn.onclick = () => {
        if (imgId) this.store.selectImage(imgId, {fromUser: true});
        this.store.setProjection('stage');
      };
      const qBtn = el('button', 'v2-proj-btn', '引用');
      qBtn.type = 'button';
      qBtn.onclick = () => {
        this.onQuoteToken?.(formatQuoteToken({kind: 'img', imageName: name, id: imgId}));
        this.store.setProjection('stage');
      };
      actCell.append(openBtn, qBtn);

      tr.append(
        el('td', 'v2-td-strong', name),
        el('td', '', catText),
        el('td', `v2-td-mono v2-reg-${regState.toLowerCase()}`, regState),
        actCell,
      );
      tb.append(tr);
    }
    tbl.append(tb);
    wrap.append(tbl);
    this.body.append(wrap);
  }

  _renderHistory() {
    const status = projectSchemeStatus(this.store.project);
    this.titleEl.textContent = '验收状态与工作区维护 · ⌘5';

    const compactBtn = el('button', 'v2-proj-btn', '清理孤儿资产并压缩 (/compact)');
    compactBtn.type = 'button';
    compactBtn.onclick = async () => {
      const res = await this.store.executeSlashCommand('/compact');
      this.store.emitChange('toast', {level: 'info', text: res.text});
    };
    this.actionsEl.append(compactBtn);

    const wrap = el('div', 'v2-swiss-doc');
    const grid = el('div', 'v2-swiss-banner');
    grid.innerHTML = `
      <div><small>交付状态</small><strong>${status.delivery?.label || status.label || '—'}</strong></div>
      <div><small>方案指纹</small><strong>${(status.schemeFingerprint || '—').slice(0, 12)}</strong></div>
      <div><small>编译状态</small><strong>${status.compilation?.status || '—'}</strong></div>
      <div><small>发布</small><strong>${status.release?.label || '未发布'}</strong></div>
    `;
    wrap.append(grid);
    wrap.append(el('p', 'v2-spec-text', `工作区路径：${this.store.projectPath || '尚未保存至磁盘（终端输入 /save）'}`));
    this.body.append(wrap);
  }
}

/**
 * ⌘K Command Palette — single keyboard-first launcher replacing all legacy top-bar CRUD buttons.
 */
export class CommandPalette {
  constructor({store, onFocusTerminal, onOpenExternalGhostty, onToggleFilmstrip}) {
    this.store = store;
    this.onFocusTerminal = onFocusTerminal;
    this.onOpenExternalGhostty = onOpenExternalGhostty;
    this.onToggleFilmstrip = onToggleFilmstrip;

    this.backdrop = el('div', 'v2-palette-backdrop');
    this.backdrop.hidden = true;

    this.box = el('div', 'v2-palette');
    this.input = el('input', 'v2-palette-input');
    this.input.type = 'text';
    this.input.placeholder = '输入指令（/open, /new, /save, /run, /graph, /ontology）或图像名称…';
    this.list = el('div', 'v2-palette-list');
    this.box.append(this.input, this.list);
    this.backdrop.append(this.box);

    this.items = [];
    this.selectedIdx = 0;

    this.backdrop.onclick = e => { if (e.target === this.backdrop) this.close(); };
    this.input.oninput = () => this._refresh();
    this.input.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); this.close(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); this.selectedIdx = (this.selectedIdx + 1) % Math.max(1, this.items.length); this._renderList(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); this.selectedIdx = (this.selectedIdx - 1 + Math.max(1, this.items.length)) % Math.max(1, this.items.length); this._renderList(); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        const raw = this.input.value.trim();
        if (raw.startsWith('/')) {
          this.close();
          this.store.executeSlashCommand(raw).then(r => this.store.emitChange('toast', {level: 'info', text: r?.text || '已执行'}));
          return;
        }
        const hit = this.items[this.selectedIdx];
        if (hit) {
          this.close();
          hit.run();
        }
      }
    };
  }

  open() {
    this.backdrop.hidden = false;
    this.store.activity.pickerOpen = true;
    this.input.value = '';
    this.selectedIdx = 0;
    this._refresh();
    this.input.focus();
  }

  close() {
    this.backdrop.hidden = true;
    this.store.activity.pickerOpen = false;
  }

  isOpen() {
    return !this.backdrop.hidden;
  }

  _catalog() {
    const cmds = [
      {title: '/open 打开 .agentcv 项目', hint: 'CLI', run: () => this.store.executeSlashCommand('/open')},
      {title: '/new 新建空白项目', hint: 'CLI', run: () => this.store.executeSlashCommand('/new')},
      {title: '/save 保存当前工作区', hint: '⌘S', run: () => this.store.executeSlashCommand('/save')},
      {title: '/run 单件试算', hint: 'Python/Rust', run: () => this.store.executeSlashCommand('/run')},
      {title: '/batch 全图集回归实算', hint: 'Python/Rust', run: () => this.store.executeSlashCommand('/batch')},
      {title: '/graph 展开方案流程图', hint: '⌘G', run: () => this.store.setProjection('graph')},
      {title: '/ontology 展开项目本体规格', hint: '⌘O', run: () => this.store.setProjection('ontology')},
      {title: '/matrix 展开全图集实算矩阵', hint: '⌘4', run: () => this.store.setProjection('matrix')},
      {title: '/history 展开验收与版本历史', hint: '⌘5', run: () => this.store.setProjection('history')},
      {title: '/compact 压缩并清理孤儿资产', hint: 'Storage', run: () => this.store.executeSlashCommand('/compact')},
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
  }

  _renderList() {
    this.list.replaceChildren();
    this.items.forEach((it, idx) => {
      const row = el('button', 'v2-palette-item');
      row.type = 'button';
      row.classList.toggle('is-selected', idx === this.selectedIdx);
      row.append(el('span', '', it.title), el('kbd', '', it.hint));
      row.onclick = () => { this.close(); it.run(); };
      this.list.append(row);
    });
  }
}
