import './ontology-visual-reader.css';
import {STANDALONE_ONTOLOGY_CSS as standaloneStyles} from './ontology-visual-reader-styles.js';
import {understandingEntries} from './project-understanding.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';

const stateNames = new Map([
  ['known', '已确认'], ['assumed', '当前假设'], ['unresolved', '未明确'], ['refuted', '已否定']
]);
const observabilityNames = new Map([
  ['visible', '直接可见'], ['estimated', '遮挡推估'], ['ambiguous', '有歧义'], ['not_observed', '不可见']
]);
const kindNames = {
  objects: '对象', relations: '关系', quantities: '量测', defects: '缺陷',
  conditions: '条件', nuisanceFactors: '干扰因子', questions: '问题'
};
const kindTones = {
  objects: 'object', relations: 'object', quantities: 'measure', defects: 'defect',
  conditions: 'slate', nuisanceFactors: 'slate', questions: 'caution'
};
const sourceKinds = new Map([
  ['human', '人工说明'], ['document', '参考文件'], ['agent', '代理提议'], ['sim_spec', '仿真规范']
]);
const bindingNames = new Map([
  ['BOUND', '方案已绑定'], ['UNBOUND', '方案尚未绑定'],
  ['MISSING', '等待核对共同理解'], ['NEEDS_REVIEW', '方案绑定待复核']
]);

const list = value => value ?? [];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const pending = entry => entry.state === 'assumed' || entry.state === 'unresolved';
const revisionText = revision => revision == null ? '版本未记录' : `第 ${revision} 版`;
const promptFor = entry => `请和我核对「${entry.name}」的检测含义、现有依据与待确认的细节。当前说明：${entry.description}`;
const button = (label, action, primary = false) =>
  `<button type="button" class="ontology-button${primary ? ' is-primary' : ''}" data-action="${action}">${esc(label)}</button>`;
const pill = (label, tone = 'slate') => `<span class="ontology-pill tone-${tone}">${esc(label)}</span>`;
const statePill = entry => pill(stateNames.get(entry.state) || '未明确', entry.state === 'known' ? 'measure' : entry.state === 'refuted' ? 'slate' : 'caution');
const empty = text => `<p class="ontology-empty">${esc(text)}</p>`;

let nextView = 0;
function elementFrom(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return template.content.firstElementChild;
}

const portalIcons = {
  story: '<rect x="8" y="3" width="24" height="22" rx="2"/><path d="M12 8h16m-16 4h16m-8 5h8m-8 4h8"/><rect x="12" y="16" width="5" height="5" rx="1"/>',
  graph: '<path d="M11 8h4l3 6m-7 6h4l3-6m6 0h5"/><rect x="3" y="5" width="8" height="6" rx="1"/><rect x="3" y="17" width="8" height="6" rx="1"/><rect x="17" y="11" width="8" height="6" rx="1"/><rect x="29" y="11" width="8" height="6" rx="1"/>',
  ledger: '<rect x="8" y="3" width="24" height="22" rx="2"/><path d="m12 9 2 2 3-4m-5 10 2 2 3-4m3-5h8m-8 8h8"/>'
};

export function renderOntologyPortalBar({activeMode, counts = {}, onSelectMode} = {}) {
  const {undiscussed = 0, inDiscussion = 0, discussed = 0} = counts;
  const cards = [
    ['story', '图文说明书', '顺畅阅读 · 目标、零件与判定逻辑'],
    ['graph', '关系与判定图谱', '对象 → 量测 → 缺陷 交互链路'],
    ['ledger', '待对齐台账', `${undiscussed ? '待讨论 ' + undiscussed : '已讨论 ' + discussed} 项 · 待拍板 ${inDiscussion} 项`]
  ];
  const root = elementFrom(`<nav class="ontology-portal-grid" lang="zh-CN" aria-label="本体阅读方式">${cards.map(([mode, title, subtitle]) =>
    `<button class="ontology-portal-card" type="button" data-mode="${mode}" aria-pressed="${activeMode === mode}">
      <svg width="40" height="28" viewBox="0 0 40 28" aria-hidden="true">${portalIcons[mode]}</svg>
      <span><strong>${title}</strong><small>${esc(subtitle)}</small></span>
    </button>`).join('')}</nav>`);
  root.addEventListener('click', event => {
    const card = event.target.closest('[data-mode]');
    if (!card) return;
    for (const item of root.children) item.setAttribute('aria-pressed', String(item === card));
    onSelectMode?.(card.dataset.mode);
  });
  return root;
}

function storyMarkup({content, revision, statusLabel, schemeAudit, classificationSpec, actions = {}, prefix}) {
  if (!content) {
    return `<article class="ontology-story" lang="zh-CN"><div class="ontology-empty">
      <h2>先明确检测目标</h2><p>可以从样图或规格开始，补齐检测对象、量测和判定依据。</p>
      <div class="ontology-actions">
        ${actions.discuss ? button('请 Agent 一起讨论缺项', 'discuss-missing', true) : ''}
        ${actions.switchMode ? button('切换到待对齐台账', 'ledger') : ''}
      </div></div>${classificationMarkup(classificationSpec)}</article>`;
  }

  const entries = understandingEntries(content);
  const byId = new Map(entries.map((entry, index) => [entry.id, {entry, index}]));
  const sources = list(content.sources);
  const sourceIndex = new Map(sources.map((source, index) => [source.id, index]));
  const open = entries.filter(entry => pending(entry) || entry.kind === 'questions');
  const {objects = [], relations = [], quantities = [], defects = [], conditions = [], nuisanceFactors = []} = content;
  const usedQuantities = new Set(defects.flatMap(defect => list(defect.quantityIds)));
  const remainingQuantities = quantities.filter(quantity => !usedQuantities.has(quantity.id));
  const binding = schemeAudit?.status === 'BOUND' && schemeAudit.revision != null
    ? `方案已绑定第 ${schemeAudit.revision} 版`
    : bindingNames.get(schemeAudit?.status) || schemeAudit?.label;
  const auditIssues = list(schemeAudit?.errors).length ? schemeAudit.errors : list(schemeAudit?.warnings);
  const name = id => byId.get(id)?.entry.name || '未指明对象';
  const resolve = ids => list(ids).flatMap(id => byId.has(id) ? [byId.get(id).entry] : []);
  const provenance = entry => {
    const indices = list(entry.sourceIds).filter(id => sourceIndex.has(id)).map(id => sourceIndex.get(id));
    return indices.length ? `<div class="ontology-provenance"><span>依据</span>${indices.map(index =>
      `<a href="#${prefix}-source-${index}" data-source="${index}" title="${esc(sources[index].ref)}">来源 ${index + 1}</a>`
    ).join('')}</div>` : '';
  };
  const title = (entry, meta = '') =>
    `<header class="ontology-card-heading"><h3>${esc(entry.name)}</h3><div class="ontology-tags">${statePill(entry)}${meta}</div></header>`;
  const description = entry => `<p class="ontology-description">${esc(entry.description)}</p>`;
  const proxy = entry => entry.observability?.visualProxy
    ? `<p class="ontology-field"><strong>图上看什么：</strong>${esc(entry.observability.visualProxy)}</p>` : '';
  const namedChips = (label, ids, tone) => {
    const resolved = resolve(ids);
    return resolved.length ? `<div class="ontology-linked"><strong>${label}</strong><div class="ontology-tags">
      ${resolved.map(entry => pill(entry.name, tone)).join('')}</div></div>` : '';
  };
  const quantityCard = (entry, compact = false) =>
    `<div class="ontology-quantity"><div class="ontology-card-heading"><strong class="ontology-quantity-name">${esc(entry.name)}</strong>
      <div class="ontology-tags">${entry.unit ? pill(entry.unit, 'measure') : ''}${entry.state !== 'known' ? statePill(entry) : ''}</div></div>
      ${description(entry)}${compact ? '' : namedChips('量测对象', entry.subjectIds, 'object')}
      ${namedChips('参考基准', entry.referenceIds, 'object')}
      ${entry.relationId ? namedChips('关联关系', [entry.relationId], 'object') : ''}
      ${provenance(entry)}</div>`;
  const boundaryCard = (entry, discuss = false) =>
    `<article class="ontology-card${discuss ? ' ontology-open-item' : ''}">${title(entry,
      entry.requiredForAcceptance ? pill('验收必测', 'caution') : '')}
      ${description(entry)}${namedChips('涉及事项', entry.aboutIds, 'slate')}${provenance(entry)}
      ${discuss && actions.discuss ? button('与 Agent 讨论', 'discuss-' + byId.get(entry.id).index) : ''}</article>`;

  return `<article class="ontology-story" lang="zh-CN">
    <header class="ontology-story-hero">
      <div class="ontology-card-heading"><h2>检测目标与共识</h2><div class="ontology-tags">
        ${pill(revisionText(revision), 'measure')}${statusLabel ? pill(statusLabel) : ''}
        ${binding ? pill(binding, schemeAudit?.status === 'BOUND' ? 'measure' : 'caution') : ''}
      </div></div>
      <p class="ontology-goal">${esc(content.goal)}</p>
      <dl class="ontology-kpis">${[
        ['对象', objects.length], ['量测', quantities.length], ['缺陷', defects.length],
        ['条件与干扰', conditions.length + nuisanceFactors.length], ['待拍板事项', open.length]
      ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    </header>
    <section class="ontology-story-section">
      <h2>一、我们在看什么（物体与空间关系）</h2>
      ${objects.length ? `<div class="ontology-card-grid">${objects.map(entry => `<article class="ontology-card ontology-object-card">
        ${title(entry, entry.observability ? pill(observabilityNames.get(entry.observability.status) || '未明确', 'object') : '')}
        ${description(entry)}${entry.parentId ? `<p class="ontology-field"><strong>所属对象：</strong>${esc(name(entry.parentId))}</p>` : ''}
        ${proxy(entry)}${provenance(entry)}</article>`).join('')}</div>` : empty('尚未记录检测对象。')}
      ${relations.length ? `<div class="ontology-relation-list"><h3>空间关系</h3>${relations.map(entry =>
        `<article class="ontology-card">
          <div class="ontology-relation-equation">
            ${pill(name(entry.subjectId), 'object')}
            <span class="ontology-predicate">${esc(entry.predicate)} <span aria-hidden="true">→</span></span>
            ${pill(name(entry.objectId), 'object')}
          </div>
          <div class="ontology-tags"><strong>${esc(entry.name)}</strong>${statePill(entry)}</div>
          ${description(entry)}${provenance(entry)}</article>`).join('')}</div>` : ''}
    </section>
    <section class="ontology-story-section">
      <h2>二、怎么判断好坏（特征量测 → 缺陷判定）</h2>
      ${defects.length ? `<div class="ontology-stack">${defects.map(entry => {
        const evidence = resolve(entry.quantityIds);
        return `<article class="ontology-card ontology-decision-card${pending(entry) ? ' is-caution' : ''}">
          ${title(entry)}${description(entry)}
          ${namedChips('观察对象', entry.subjectIds, 'object')}
          ${namedChips('相关关系', entry.relationIds, 'object')}
          ${evidence.length ? `<div class="ontology-linked"><strong>依据量测</strong><div class="ontology-card-grid">
            ${evidence.map(item => quantityCard(item, true)).join('')}</div></div>` : ''}
          ${provenance(entry)}</article>`;
      }).join('')}</div>` : empty('尚未记录缺陷判定。')}
      ${remainingQuantities.length ? `<div class="ontology-stack"><h3>其他关键量测</h3>
        <div class="ontology-card-grid">${remainingQuantities.map(quantityCard).join('')}</div></div>` : ''}
      ${classificationMarkup(classificationSpec)}
    </section>
    <section class="ontology-story-section">
      <h2>三、适用边界、干扰与待拍板事项</h2>
      <div class="${nuisanceFactors.length ? 'ontology-card-grid' : 'ontology-stack'}">
        <div class="ontology-stack"><h3>现场适用条件</h3>
          ${conditions.length ? conditions.map(entry => boundaryCard(entry)).join('') : empty('尚未记录现场适用条件。')}</div>
        ${nuisanceFactors.length ? `<div class="ontology-stack"><h3>非缺陷干扰因子</h3>
          ${nuisanceFactors.map(entry => boundaryCard(entry)).join('')}</div>` : ''}
      </div>
      <div class="ontology-stack"><h3>待拍板／未理清事项</h3>
        ${open.length ? `<div class="ontology-card-grid">${open.map(entry => boundaryCard(entry, true)).join('')}</div>`
          : empty('暂无待拍板事项。')}</div>
    </section>
    <details class="ontology-sources-drawer">
      <summary>原始依据与来源记录 (${sources.length} 条)</summary>
      <div class="ontology-stack">${sources.map((source, index) =>
        `<article class="ontology-card" id="${prefix}-source-${index}" tabindex="-1">
          <div class="ontology-tags">${pill(`来源 ${index + 1}`)}${pill(sourceKinds.get(source.kind) || '来源记录')}</div>
          <h3>${esc(source.ref)}</h3><p class="ontology-description">${esc(source.text)}</p>
        </article>`).join('') || empty('暂无原始依据。')}</div>
    </details>
    ${binding || Object.values(actions).some(Boolean) ? `<footer class="ontology-story-footer">
      ${binding ? `<div><strong>${esc(binding)}</strong>${auditIssues[0]?.message ? `<p>${esc(auditIssues[0].message)}</p>` : ''}</div>` : ''}
      <div class="ontology-actions">
        ${actions.switchMode ? button('切换关系图谱', 'graph', true) : ''}
        ${actions.edit ? button('编辑共同理解', 'edit') : ''}
        ${actions.exportHtml ? button('导出交互式 HTML 图谱', 'html') : ''}
        ${actions.exportMarkdown ? button('导出 Markdown', 'markdown') : ''}
      </div></footer>` : ''}
  </article>`;
}

function classificationMarkup(spec) {
  if (!spec) return '';
  const categories = list(spec.categories);
  const qualities = new Map([['good', ['合格', 'measure']], ['bad', ['不良', 'defect']],
    ['undetermined', ['待判定', 'caution']]]);
  const ruleCounts = new Map();
  for (const rule of list(spec.rules)) ruleCounts.set(rule.categoryId, (ruleCounts.get(rule.categoryId) || 0) + 1);
  return `<section class="ontology-stack"><h3>分类类别</h3>
    ${categories.length ? `<div class="ontology-card-grid">${categories.map(category => {
      const [label, tone] = qualities.get(category.quality) || ['未明确', 'slate'];
      const routes = [
        ruleCounts.has(category.id) ? `${ruleCounts.get(category.id)} 条判定规则` : '',
        spec.coverage?.fallbackCategoryId === category.id ? '规则未命中时归入此类' : '',
        Object.values(spec.missing || {}).includes(category.id) ? '接收部分量测缺失结果' : ''
      ].filter(Boolean);
      return `<article class="ontology-card"><div class="ontology-card-heading">
        <h4>${esc(category.label || category.id)}</h4>${pill(label, tone)}</div>
        ${routes.length ? `<p>${routes.join(' · ')}</p>` : ''}</article>`;
    }).join('')}</div>` : empty('尚未列出分类类别。')}</section>`;
}

export function renderOntologyStoryView({
  project, content, revision, statusLabel, schemeAudit, classificationSpec, onDiscuss, onEdit, onSwitchMode, onExportHtml, onExportMarkdown
} = {}) {
  const scheme = project?.purposeScheme || project?.data?.purposeScheme;
  const root = elementFrom(storyMarkup({
    content, revision, statusLabel,
    classificationSpec: classificationSpec ?? scheme?.classificationSpec,
    schemeAudit: schemeAudit ?? auditSchemeUnderstanding(project || {}, scheme),
    prefix: `ontology-${++nextView}`,
    actions: {discuss: onDiscuss, edit: onEdit, switchMode: onSwitchMode, exportHtml: onExportHtml, exportMarkdown: onExportMarkdown}
  }));
  mountSources(root);
  const entries = understandingEntries(content);
  const actions = {
    'discuss-missing': () => onDiscuss?.('请结合样图和资料，和我确认检测目标、观察对象、判定依据及尚未明确的条件。'),
    ledger: () => onSwitchMode?.('ledger'),
    graph: () => onSwitchMode?.('graph'),
    edit: () => onEdit?.(),
    html: () => onExportHtml?.(),
    markdown: () => onExportMarkdown?.()
  };
  root.addEventListener('click', event => {
    const action = event.target.closest('button[data-action]')?.dataset.action;
    if (!action) return;
    if (action.startsWith('discuss-') && action !== 'discuss-missing') {
      onDiscuss?.(promptFor(entries[Number(action.slice('discuss-'.length))]));
    } else actions[action]?.();
  });
  return root;
}

function mountSources(root) {
  if (!root) return;
  const drawer = root.querySelector('.ontology-sources-drawer');
  if (!drawer) return;
  const sources = drawer.querySelectorAll('[id]');
  root.addEventListener('click', event => {
    const link = event.target.closest('[data-source]');
    if (!link) return;
    const source = sources[Number(link.dataset.source)];
    if (!source) return;
    event.preventDefault();
    drawer.open = true;
    source.focus();
    source.scrollIntoView({block: 'nearest'});
  });
}

const lanes = [
  {kind: 'objects', label: '物理对象', x: 24, width: 210},
  {kind: 'quantities', label: '视觉量测与特征', x: 284, width: 220},
  {kind: 'defects', label: '缺陷与判定', x: 554, width: 220}
];
const svgWidth = 800;
const graphTop = 46;
const nodeHeight = 46;
const nodeGap = 10;

function groupIndices(indices, keyFor) {
  const groups = new Map();
  for (const index of indices) {
    const key = keyFor(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(index);
  }
  return groups;
}

function graphModel(content) {
  if (!lanes.some(({kind}) => content?.[kind]?.length)) return null;
  const entries = understandingEntries(content);
  const byId = new Map(entries.map((entry, index) => [entry.id, index]));
  const groups = groupIndices(entries.keys(), index => entries[index].kind);
  const relationsBySubject = groupIndices(groups.get('relations') || [], index => entries[index].subjectId);
  const boxes = new Map();
  const edges = [];
  const addBox = (index, x, y, width, height, style = 'node') =>
    boxes.set(index, {x, y, width, height, style});
  const addEdges = (ids, index, route) => {
    for (const id of new Set(ids)) if (byId.has(id)) edges.push({from: byId.get(id), to: index, route});
  };

  let laneBottom = graphTop;
  let relationTrack = 0;
  for (const {kind, x, width} of lanes) {
    let y = graphTop;
    for (const index of groups.get(kind) || []) {
      addBox(index, x, y, width, nodeHeight);
      y += nodeHeight + nodeGap;
      if (kind !== 'objects') continue;
      for (const relation of relationsBySubject.get(entries[index].id) || []) {
        addBox(relation, x + 14, y - 4, width - 14, 26, 'relation');
        boxes.get(relation).track = relationTrack++;
        y += 32;
      }
    }
    laneBottom = Math.max(laneBottom, y - nodeGap);
  }
  for (const [index, entry] of entries.entries()) {
    switch (entry.kind) {
      case 'objects':
        addEdges([entry.parentId], index, 'parent');
        break;
      case 'relations':
        addEdges([entry.subjectId], index, 'relation');
        if (byId.has(entry.objectId)) edges.push({from: index, to: byId.get(entry.objectId), route: 'relation'});
        break;
      case 'quantities':
        addEdges([...list(entry.subjectIds), ...list(entry.referenceIds), entry.relationId], index, 'lane');
        break;
      case 'defects':
        addEdges(list(entry.quantityIds), index, 'lane');
        addEdges([...list(entry.subjectIds), ...list(entry.relationIds)], index, 'bypass');
        break;
      default:
        addEdges(list(entry.aboutIds), index, 'context');
    }
  }

  const hasBypass = edges.some(edge => edge.route === 'bypass');
  const bandTop = laneBottom + (hasBypass ? 44 : 18);
  const context = ['conditions', 'nuisanceFactors', 'questions'].flatMap(kind => groups.get(kind) || []);
  context.forEach((index, position) => {
    addBox(index, 24 + position % 4 * 190, bandTop + 32 + Math.floor(position / 4) * 44, 180, 38, 'context');
  });
  const height = context.length
    ? bandTop + 32 + Math.ceil(context.length / 4) * 44 + 12
    : bandTop + 8;
  return {entries, edges, boxes, laneBottom, bandTop, hasContext: Boolean(context.length), height};
}

function graphPath(edge, model) {
  const {from, to, route} = edge;
  const a = model.boxes.get(from);
  const b = model.boxes.get(to);
  if (route === 'context' || !a || !b) return '';
  const y1 = a.y + a.height / 2, y2 = b.y + b.height / 2;
  if (route === 'relation' || route === 'parent') {
    const track = a.track ?? b.track ?? from;
    const gutter = 6 + track % 5 * 3;
    const bend = Math.min(12, Math.abs(y2 - y1) / 2);
    const direction = Math.sign(y2 - y1);
    return `M${a.x} ${y1}H${gutter + 5}Q${gutter} ${y1} ${gutter} ${y1 + direction * bend}
      V${y2 - direction * bend}Q${gutter} ${y2} ${gutter + 5} ${y2}H${b.x}`;
  }
  const x1 = a.x + a.width, x2 = b.x;
  if (route === 'bypass') {
    // Use the gutters and a dedicated route below the nodes for direct object-to-defect links.
    const left = 245 + from % 4 * 6;
    const right = 542 - to % 4 * 6;
    const bottom = model.laneBottom + 15 + (from + to) % 4 * 7;
    return `M${x1} ${y1}C${left} ${y1} ${left} ${y1 + 5} ${left} ${y1 + 13}
      V${bottom - 8}Q${left} ${bottom} ${left + 8} ${bottom}
      H${right - 8}Q${right} ${bottom} ${right} ${bottom - 8}
      V${y2 + 13}C${right} ${y2 + 5} ${right} ${y2} ${x2} ${y2}`;
  }
  const middle = (x1 + x2) / 2;
  return `M${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`;
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-CN', {granularity: 'grapheme'}) : null;
function titleLines(value, limit, maxLines) {
  const normalized = value.replace(/\s+/gu, ' ').trim();
  const chars = segmenter ? Array.from(segmenter.segment(normalized), part => part.segment) : Array.from(normalized);
  const lines = [];
  for (let i = 0; i < maxLines && chars.length; i++) {
    const truncated = i === maxLines - 1 && chars.length > limit;
    lines.push(chars.splice(0, truncated ? limit - 1 : limit).join('').trim() + (truncated ? '…' : ''));
  }
  return lines;
}

function graphNode(entry, index, box) {
  const {x, y, width, height, style} = box;
  const state = stateNames.has(entry.state) ? entry.state : 'unresolved';
  const label = style === 'relation' ? entry.predicate || entry.name : entry.name;
  const fontSize = style === 'node' ? 12.5 : 11.5;
  const lineHeight = 15;
  const textWidth = width - 34;
  const lines = titleLines(label, Math.floor(textWidth / (fontSize * 1.03)), style === 'relation' ? 1 : 2);
  const start = (height - lines.length * lineHeight) / 2 + 11.5;
  const accessibleName = `${kindNames[entry.kind]}，${entry.name}，${stateNames.get(state)}`;
  return `<g class="ontology-graph-node tone-${kindTones[entry.kind]} state-${state} shape-${style}" transform="translate(${x} ${y})"
      data-node="${index}" role="button" tabindex="0" aria-pressed="false" aria-label="${esc(accessibleName)}">
    <title>${esc(label === entry.name ? accessibleName : `${accessibleName}：${label}`)}</title>
    <rect class="ontology-node-frame" width="${width}" height="${height}" rx="${style === 'relation' ? 13 : 6}"/>
    <circle class="ontology-node-dot" cx="13" cy="${height / 2}" r="3.5"/>
    <svg x="23" width="${textWidth}" height="${height}" overflow="hidden" aria-hidden="true">
      <text class="ontology-node-title" font-size="${fontSize}">${lines.map((line, row) =>
        `<tspan x="0" y="${start + row * lineHeight}">${esc(line)}</tspan>`).join('')}</text>
    </svg>
  </g>`;
}

function graphMarkup(model, prefix) {
  if (!model) return `<section class="ontology-graph-shell" lang="zh-CN">${empty('记录对象、量测或缺陷后，这里会显示它们的关系和判定链路。')}</section>`;
  const {entries, edges, boxes, height, bandTop, hasContext} = model;
  const fullTitle = '关系与判定图谱';
  return `<section class="ontology-graph-shell" lang="zh-CN" aria-label="${fullTitle}">
    <div class="ontology-graph-legend">
      <div class="ontology-tags">${pill('对象', 'object')}${pill('量测', 'measure')}${pill('缺陷', 'defect')}
        <span class="ontology-line-key">已确认实线</span><span class="ontology-line-key is-dashed">假设虚线</span></div>
      <button class="ontology-button" type="button" data-reset disabled>重置高亮</button>
    </div>
    <div class="ontology-graph-scroll" tabindex="0" role="region" aria-label="可滚动的图谱画布">
      <svg class="ontology-graph-canvas" viewBox="0 0 ${svgWidth} ${height}" width="${svgWidth}" height="${height}" role="group" aria-label="${fullTitle}">
        <defs>
          <marker id="${prefix}-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path class="ontology-arrow" d="M0 0 8 4 0 8z"/>
          </marker>
          <marker id="${prefix}-arrow-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path class="ontology-arrow is-connected" d="M0 0 8 4 0 8z"/>
          </marker>
        </defs>
        ${lanes.map(({kind, label, x, width}) =>
          `<g class="ontology-lane tone-${kindTones[kind]}">
            <text x="${x}" y="24">${label}</text><text class="ontology-lane-count" x="${x + width}" y="24" text-anchor="end">${entries.filter(entry => entry.kind === kind).length}</text>
            <path d="M${x} 35h${width}"/>
          </g>`).join('')}
        ${hasContext ? `<rect class="ontology-band" x="16" y="${bandTop}" width="768" height="${height - bandTop - 12}" rx="6"/>
          <text class="ontology-band-label" x="24" y="${bandTop + 22}">适用条件、干扰与待拍板事项</text>` : ''}
        <g aria-hidden="true">${edges.map((edge, index) => {
          const path = graphPath(edge, model);
          if (!path) return '';
          const uncertain = pending(entries[edge.from]) || pending(entries[edge.to]);
          return `<path class="ontology-graph-edge${uncertain ? ' is-dashed' : ''}" data-edge="${index}"
            d="${path}" marker-end="url(#${prefix}-arrow)"/>`;
        }).join('')}</g>
        ${[...boxes].map(([index, box]) => graphNode(entries[index], index, box)).join('')}
      </svg>
    </div>
    <div class="ontology-graph-inspector" aria-live="polite" aria-label="节点详情">
      <p>选择图中的对象、关系或判定项，查看说明及上下游依据。</p>
    </div>
  </section>`;
}

function interactionData(model, prefix) {
  if (!model) return null;
  return {
    prefix,
    entries: model.entries.map(entry => ({
      name: entry.name, description: entry.description, kind: entry.kind, id: entry.id,
      category: kindNames[entry.kind], tone: kindTones[entry.kind], status: stateNames.get(entry.state) || '未明确',
      stateTone: entry.state === 'known' ? 'measure' : entry.state === 'refuted' ? 'slate' : 'caution',
      visibility: observabilityNames.get(entry.observability?.status), proxy: entry.observability?.visualProxy,
      predicate: entry.predicate, unit: entry.unit, required: entry.requiredForAcceptance
    })),
    links: model.edges.map(({from, to}) => [from, to])
  };
}

// Keep this controller self-contained so the desktop and exported HTML share the same interactions.
function mountGraph(root, data, onDiscuss, onEdit) {
  if (!root || !data) return;
  const {entries, links, prefix} = data;
  const inspector = root.querySelector('.ontology-graph-inspector');
  const reset = root.querySelector('[data-reset]');
  const placeholder = inspector.firstElementChild;
  const nodes = Array.from(root.querySelectorAll('[data-node]'));
  const edges = Array.from(root.querySelectorAll('[data-edge]'));
  const upstream = entries.map(() => new Set());
  const downstream = entries.map(() => new Set());
  for (const [from, to] of links) {
    upstream[to].add(from);
    downstream[from].add(to);
  }
  let selected = null;

  function el(tag, text, className) {
    const element = root.ownerDocument.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function inspectorButton(label, className, act) {
    const node = el('button', label, className);
    node.type = 'button';
    node.addEventListener('click', act);
    return node;
  }
  function jumps(label, indices) {
    const group = el('div', null, 'ontology-linked');
    group.append(el('strong', label));
    const tags = el('div', null, 'ontology-tags');
    for (const index of indices) {
      const entry = entries[index];
      const jump = inspectorButton(entry.name, 'ontology-pill tone-' + entry.tone, () => {
        select(index);
        inspector.querySelector('h3')?.focus({preventScroll: true});
      });
      jump.title = entry.category + '：' + entry.name;
      tags.append(jump);
    }
    group.append(tags);
    return group;
  }
  function renderInspector() {
    if (selected === null) {
      inspector.replaceChildren(placeholder);
      return;
    }
    const item = entries[selected];
    const header = el('div', null, 'ontology-card-heading');
    const title = el('h3', item.name);
    title.tabIndex = -1;
    const tags = el('div', null, 'ontology-tags');
    tags.append(el('span', item.category, 'ontology-pill tone-' + item.tone),
      el('span', item.status, 'ontology-pill tone-' + item.stateTone));
    header.append(title, tags);
    inspector.replaceChildren(header, el('p', item.description, 'ontology-description'));
    const fields = [
      ['关系含义', item.predicate], ['可见性', item.visibility], ['图上看什么', item.proxy], ['单位', item.unit],
      ['验收要求', item.required === true ? '验收必测' : item.required === false ? '记录条件' : '']
    ];
    const details = el('dl', null, 'ontology-inspector-fields');
    for (const [label, text] of fields) {
      if (!text) continue;
      const field = el('div');
      field.append(el('dt', label), el('dd', text));
      details.append(field);
    }
    if (details.children.length) inspector.append(details);
    if (upstream[selected].size) inspector.append(jumps('上游依据', upstream[selected]));
    if (downstream[selected].size) inspector.append(jumps('下游关联', downstream[selected]));

    if (onDiscuss || onEdit) {
      const actions = el('div', null, 'ontology-actions');
      if (onDiscuss) actions.append(inspectorButton('与 Agent 讨论此项', 'ontology-button is-primary', () => onDiscuss(item)));
      if (onEdit) actions.append(inspectorButton('去编辑修改', 'ontology-button', () => onEdit(item.kind, item.id)));
      inspector.append(actions);
    }
  }
  function select(index) {
    selected = index;
    const ancestors = new Set();
    const descendants = new Set();
    const connected = new Set();
    if (selected !== null) {
      ancestors.add(selected);
      for (const id of ancestors) for (const prev of upstream[id]) ancestors.add(prev);
      descendants.add(selected);
      for (const id of descendants) for (const next of downstream[id]) descendants.add(next);
      for (const id of ancestors) connected.add(id);
      for (const id of descendants) connected.add(id);
    }
    for (const node of nodes) {
      const id = Number(node.dataset.node);
      node.setAttribute('aria-pressed', String(id === selected));
      node.classList.toggle('is-selected', id === selected);
      node.classList.toggle('is-connected', id !== selected && connected.has(id));
      node.classList.toggle('is-dimmed', selected !== null && !connected.has(id));
    }
    for (const edge of edges) {
      const [from, to] = links[Number(edge.dataset.edge)];
      const active = selected !== null && ((ancestors.has(from) && ancestors.has(to)) || (descendants.has(from) && descendants.has(to)));
      edge.classList.toggle('is-connected', active);
      edge.classList.toggle('is-dimmed', selected !== null && !active);
      edge.setAttribute('marker-end', 'url(#' + prefix + (active ? '-arrow-active)' : '-arrow)'));
    }
    reset.disabled = selected === null;
    renderInspector();
  }

  root.addEventListener('click', event => {
    const node = event.target.closest('[data-node]');
    if (node) select(Number(node.dataset.node));
    else if (event.target.closest('[data-reset]')) {
      const previouslySelected = root.querySelector('.ontology-graph-node.is-selected');
      select(null);
      previouslySelected?.focus({preventScroll: true});
    }
  });
  root.addEventListener('keydown', event => {
    const node = event.target.closest('[data-node]');
    if (!node || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    select(Number(node.dataset.node));
  });
}

export function renderOntologyGraphView({content, onDiscuss, onEdit} = {}) {
  const model = graphModel(content);
  const prefix = `ontology-${++nextView}`;
  const root = elementFrom(graphMarkup(model, prefix));
  mountGraph(root, interactionData(model, prefix), onDiscuss && (item => onDiscuss(promptFor(item))), onEdit);
  return root;
}

function inlineJson(data) {
  // Neutralize the HTML script delimiter as well as JavaScript line separators.
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function buildStandaloneOntologyHtml({projectName, content, revision, statusLabel, classificationSpec} = {}) {
  const model = graphModel(content);
  const prefix = 'ontology-export';
  const now = new Date();
  const timestamp = new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium', timeStyle: 'medium', hour12: false
  }).format(now);
  const title = projectName || '检测项目';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · 关系与判定图谱</title>
<style>${standaloneStyles}</style>
</head>
<body class="ontology-export">
<main class="ontology-export-main">
  <header class="ontology-export-header">
    <div><h1>${esc(title)}</h1><div class="ontology-tags">
      ${pill(revisionText(revision), 'measure')}${statusLabel ? pill(statusLabel) : ''}
      <span class="ontology-export-timestamp">导出于 <time datetime="${esc(now.toISOString())}">${esc(timestamp)}</time></span>
    </div></div>
    <button type="button" class="ontology-button" data-print>打印</button>
  </header>
  ${graphMarkup(model, prefix)}
  ${storyMarkup({content, revision, statusLabel, classificationSpec, prefix})}
</main>
<script>
(${mountGraph.toString()})(document.querySelector('.ontology-graph-shell'), ${inlineJson(interactionData(model, prefix))});
(${mountSources.toString()})(document.querySelector('.ontology-story'));
document.querySelector('[data-print]').addEventListener('click', () => window.print());
</script>
</body>
</html>`;
}
