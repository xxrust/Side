import './ontology-visual-reader.css';
import {STANDALONE_ONTOLOGY_CSS as standaloneStyles} from './ontology-visual-reader-styles.js';
import {understandingEntries} from './project-understanding.js';
import {auditSchemeUnderstanding} from './semantic-scheme.js';

const stateNames = new Map([
  ['known', '已确认'],
  ['assumed', '待拍板假设'],
  ['unresolved', '未明确'],
  ['refuted', '已否定']
]);
const obsNames = new Map([
  ['visible', '直接可见'],
  ['estimated', '遮挡推估'],
  ['ambiguous', '存在歧义'],
  ['not_observed', '当前不可见']
]);
const kindNames = {
  objects: '物理对象',
  relations: '空间基准',
  quantities: '视觉量测',
  defects: '缺陷判定',
  conditions: '适用条件',
  nuisanceFactors: '非缺陷波动',
  questions: '待复核项'
};
const kindTones = {
  objects: 'object',
  relations: 'object',
  quantities: 'measure',
  defects: 'defect',
  conditions: 'slate',
  nuisanceFactors: 'slate',
  questions: 'caution'
};
const kindDot = {
  objects: 'is-obj',
  relations: 'is-obj',
  quantities: 'is-ok',
  defects: 'is-ng',
  conditions: '',
  nuisanceFactors: '',
  questions: 'is-warn'
};
const sourceKinds = new Map([
  ['human', '人工确认'],
  ['document', '参考文件'],
  ['agent', 'Agent 提议'],
  ['sim_spec', '仿真规范']
]);
const bindingNames = new Map([
  ['BOUND', '方案已绑定'],
  ['UNBOUND', '未绑定方案'],
  ['MISSING', '尚未定版'],
  ['NEEDS_REVIEW', '需重新核对绑定']
]);

const list = value => Array.isArray(value) ? value : [];
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));
const isPending = entry => entry.state === 'assumed' || entry.state === 'unresolved';
const isInternalFlag = entry => entry.kind === 'quantities' && String(entry.unit || '').toLowerCase() === 'boolean';
const promptFor = entry => `请和我核对「${entry.name}」的检测含义、视觉依据与边界条件。当前说明：${entry.description}`;

let nextView = 0;
function elementFrom(markup) {
  const tpl = document.createElement('template');
  tpl.innerHTML = markup.trim();
  return tpl.content.firstElementChild;
}

const segIcons = {
  story: '<rect x="2.5" y="2" width="11" height="12" rx="1.2"/><path d="M5 5.5h6M5 8.2h6M5 10.9h3.8"/>',
  graph: '<circle cx="3.2" cy="4.2" r="1.5"/><circle cx="3.2" cy="11.8" r="1.5"/><circle cx="12.5" cy="8" r="1.7"/><path d="M4.7 4.2h3.2L10.8 8M4.7 11.8h3.2L10.8 8"/>',
  ledger: '<path d="M2.5 4.2l1.4 1.4 2.4-2.4M8 4.5h5.5M2.5 10.2l1.4 1.4 2.4-2.4M8 10.5h5.5"/>'
};

export function renderOntologyPortalBar({activeMode, counts = {}, hasContent = false, onSelectMode, onExportHtml} = {}) {
  const {undiscussed = 0, inDiscussion = 0} = counts;
  const openBadge = undiscussed + inDiscussion;
  const modes = [
    ['story', '规格说明书', ''],
    ['graph', '关系图谱', ''],
    ['ledger', '对齐台账', openBadge ? String(openBadge) : '']
  ];
  const root = elementFrom(`
    <div class="ontology-toolbar" lang="zh-CN">
      <nav class="ontology-segmented" aria-label="本体视图切换">
        ${modes.map(([mode, label, badge]) => `
          <button type="button" class="ontology-seg-btn" data-mode="${mode}" aria-pressed="${activeMode === mode}">
            <svg viewBox="0 0 16 16" aria-hidden="true">${segIcons[mode]}</svg>
            <span>${label}</span>
            ${badge ? `<span class="ontology-seg-count${undiscussed ? ' is-alert' : ''}">${badge}</span>` : ''}
          </button>`).join('')}
      </nav>
      <div class="ontology-toolbar-meta">
        ${hasContent && onExportHtml ? `<button type="button" class="ontology-toolbar-btn" data-export-html>导出 HTML 图谱</button>` : ''}
      </div>
    </div>
  `);
  root.addEventListener('click', event => {
    const modeBtn = event.target.closest('[data-mode]');
    if (modeBtn) {
      onSelectMode?.(modeBtn.dataset.mode);
      return;
    }
    if (event.target.closest('[data-export-html]')) onExportHtml?.();
  });
  return root;
}

/* Dynamic CAD-style monochrome engineering schematic for Section 01 */
function geometryBlueprintSvg(objects, relations) {
  if (!objects.length) return '';
  const rel = relations[0];
  const sub = rel ? objects.find(o => o.id === rel.subjectId) : objects[0];
  const obj = rel ? objects.find(o => o.id === rel.objectId) : objects[1];
  const short = (text, max = 12) => {
    const s = String(text || '').replace(/（[^）]*）|\([^)]*\)/g, '').trim();
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  };

  if (sub && obj && /内|包|含|inside|within/i.test(`${rel?.predicate || ''}${rel?.name || ''}`)) {
    return `
      <figure class="ontology-blueprint-box">
        <figcaption class="ontology-blueprint-caption">
          <span>空间基准示意</span>
          <span class="ont-mono">TOP VIEW · DATUM</span>
        </figcaption>
        <svg class="ontology-blueprint-svg" viewBox="0 0 280 184" role="img" aria-label="对象空间包含示意图">
          <defs>
            <pattern id="ont-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="#e4e4e7" stroke-width="1"/>
            </pattern>
          </defs>
          <!-- Centerline datum crosshairs -->
          <line x1="140" y1="12" x2="140" y2="172" stroke="#d4d4d8" stroke-width="0.8" stroke-dasharray="4 3"/>
          <line x1="18" y1="92" x2="262" y2="92" stroke="#d4d4d8" stroke-width="0.8" stroke-dasharray="4 3"/>
          <!-- Outer base object -->
          <rect x="48" y="34" width="184" height="116" rx="14" fill="#fafafa" stroke="#52525b" stroke-width="1.3"/>
          <!-- Weld / perimeter inspection ring -->
          <rect x="64" y="48" width="152" height="88" rx="9" fill="url(#ont-hatch)" stroke="#0f766e" stroke-width="1" stroke-dasharray="3 2"/>
          <!-- Inner top object -->
          <rect x="74" y="58" width="132" height="68" rx="5" fill="#ffffff" stroke="#09090b" stroke-width="1.5"/>
          <!-- Clearance dimension marker (right side) -->
          <line x1="206" y1="128" x2="206" y2="162" stroke="#0f766e" stroke-width="0.9"/>
          <line x1="232" y1="128" x2="232" y2="162" stroke="#0f766e" stroke-width="0.9"/>
          <line x1="206" y1="156" x2="232" y2="156" stroke="#0f766e" stroke-width="1.2"/>
          <text x="219" y="170" text-anchor="middle" font-size="9.5" font-family="ui-monospace,monospace" fill="#0f766e">余量 ≥ 0</text>
          <!-- Callout leaders -->
          <polyline points="74,66 42,24 14,24" fill="none" stroke="#09090b" stroke-width="0.9"/>
          <circle cx="74" cy="66" r="2" fill="#09090b"/>
          <text x="14" y="20" font-size="10.5" font-weight="600" fill="#09090b">${esc(short(sub.name))}</text>
          <polyline points="232,54 250,24 268,24" fill="none" stroke="#52525b" stroke-width="0.9"/>
          <circle cx="232" cy="54" r="2" fill="#52525b"/>
          <text x="268" y="20" text-anchor="end" font-size="10.5" font-weight="600" fill="#52525b">${esc(short(obj.name))}</text>
          <text x="140" y="96" text-anchor="middle" font-size="10" fill="#71717a">${esc(short(rel?.predicate || '位于内部'))}</text>
        </svg>
      </figure>
    `;
  }

  // Generic 1-or-2 object engineering datum schematic
  return `
    <figure class="ontology-blueprint-box">
      <figcaption class="ontology-blueprint-caption">
        <span>检测对象示意</span>
        <span class="ont-mono">DATUM VIEW</span>
      </figcaption>
      <svg class="ontology-blueprint-svg" viewBox="0 0 280 156" role="img" aria-label="检测对象结构示意图">
        <line x1="140" y1="10" x2="140" y2="146" stroke="#e4e4e7" stroke-width="0.8" stroke-dasharray="4 3"/>
        <line x1="16" y1="78" x2="264" y2="78" stroke="#e4e4e7" stroke-width="0.8" stroke-dasharray="4 3"/>
        ${obj ? `
          <rect x="26" y="42" width="96" height="72" rx="4" fill="#ffffff" stroke="#09090b" stroke-width="1.4"/>
          <text x="74" y="82" text-anchor="middle" font-size="11" font-weight="600" fill="#09090b">${esc(short(sub.name))}</text>
          <rect x="158" y="42" width="96" height="72" rx="4" fill="#fafafa" stroke="#52525b" stroke-width="1.3"/>
          <text x="206" y="82" text-anchor="middle" font-size="11" font-weight="600" fill="#52525b">${esc(short(obj.name))}</text>
          <line x1="122" y1="78" x2="158" y2="78" stroke="#0f766e" stroke-width="1.2"/>
          <text x="140" y="30" text-anchor="middle" font-size="10" fill="#0f766e">${esc(short(rel?.predicate || '相对基准'))}</text>
        ` : `
          <rect x="64" y="36" width="152" height="84" rx="5" fill="#ffffff" stroke="#09090b" stroke-width="1.4"/>
          <text x="140" y="82" text-anchor="middle" font-size="11.5" font-weight="600" fill="#09090b">${esc(short(sub.name))}</text>
        `}
      </svg>
    </figure>
  `;
}

function storyMarkup({content, revision, statusLabel, schemeAudit, classificationSpec, actions = {}, prefix}) {
  if (!content) {
    return `
      <article class="ontology-story" lang="zh-CN">
        <div class="ontology-empty">
          <strong>尚未建立项目本体说明书</strong>
          <p>请先明确检测目标、物理对象、关键量测与缺陷边界，再生成结构化说明书。</p>
          <div class="ontology-actions">
            ${actions.discuss ? `<button type="button" class="ontology-btn is-primary" data-action="discuss-missing">请 Agent 一起讨论缺项</button>` : ''}
            ${actions.switchMode ? `<button type="button" class="ontology-btn" data-action="ledger">前往对齐台账</button>` : ''}
          </div>
        </div>
      </article>
    `;
  }

  const entries = understandingEntries(content);
  const byId = new Map(entries.map((entry, index) => [entry.id, {entry, index}]));
  const sources = list(content.sources);
  const sourceIndex = new Map(sources.map((s, i) => [s.id, i]));
  const nameOf = id => byId.get(id)?.entry.name || '未指明对象';
  const resolve = ids => list(ids).map(id => byId.get(id)?.entry).filter(Boolean);

  const objects = list(content.objects);
  const relations = list(content.relations);
  const allQuantities = list(content.quantities);
  const physicalQuantities = allQuantities.filter(q => !isInternalFlag({...q, kind: 'quantities'}));
  const internalFlags = allQuantities.filter(q => isInternalFlag({...q, kind: 'quantities'}));
  const defects = list(content.defects);
  const conditions = list(content.conditions);
  const nuisances = list(content.nuisanceFactors);
  const openItems = entries.filter(e => isPending(e) || e.kind === 'questions');

  const usedPhysicalIds = new Set(defects.flatMap(d => list(d.quantityIds)));
  const extraPhysical = physicalQuantities.filter(q => !usedPhysicalIds.has(q.id));

  const bindingText = schemeAudit?.status === 'BOUND' && schemeAudit.revision != null
    ? `方案已绑定 v${schemeAudit.revision}`
    : bindingNames.get(schemeAudit?.status) || '';

  const refLinks = entry => {
    const idxList = list(entry.sourceIds).filter(id => sourceIndex.has(id)).map(id => sourceIndex.get(id));
    if (!idxList.length) return '';
    return idxList.map(i => `<a class="ontology-ref-link" href="#${prefix}-src-${i}" data-source="${i}" title="${esc(sources[i].ref)}">[${i + 1}]</a>`).join(' ');
  };

  // Only emit status badge when an item is NOT in default confirmed ('known') state
  const stateNotice = entry => {
    if (entry.state === 'known') return '';
    const tone = entry.state === 'refuted' ? '' : ' is-warn';
    return `<span class="ont-tag${tone}">${esc(stateNames.get(entry.state) || '未明确')}</span>`;
  };

  const renderMeasurementTable = items => {
    if (!items.length) return '';
    return `
      <table class="ontology-spec-table">
        <thead><tr><th>关键量测指标</th><th>物理含义与计算方式</th><th>单位</th></tr></thead>
        <tbody>
          ${items.map(q => {
            const refs = [
              q.referenceIds?.length ? `基准：${resolve(q.referenceIds).map(e => e.name).join('、')}` : '',
              q.relationId ? `关联：${nameOf(q.relationId)}` : ''
            ].filter(Boolean).join(' · ');
            return `
              <tr>
                <td>
                  ${esc(q.name)} ${refLinks(q)}
                  ${q.state !== 'known' ? `<span class="ontology-table-sub">${esc(stateNames.get(q.state))}</span>` : ''}
                  ${refs ? `<span class="ontology-table-sub">${esc(refs)}</span>` : ''}
                </td>
                <td>${esc(q.description)}</td>
                <td>${esc(q.unit || '—')}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  };

  const categories = list(classificationSpec?.categories);
  const ruleCounts = new Map();
  for (const r of list(classificationSpec?.rules)) ruleCounts.set(r.categoryId, (ruleCounts.get(r.categoryId) || 0) + 1);

  return `
    <article class="ontology-story" lang="zh-CN">
      <header class="ontology-spec-header">
        <div class="ontology-spec-eyebrow">
          <div class="ontology-spec-eyebrow-left">
            <span class="ontology-spec-eyebrow-label">INSPECTION SPECIFICATION</span>
            <span class="ont-mono">v${revision ?? 0}</span>
            ${statusLabel ? `<span class="ont-flag is-ok"><i class="ont-dot is-ok"></i>${esc(statusLabel)}</span>` : ''}
          </div>
          ${bindingText ? `<span class="ont-flag${schemeAudit?.status === 'BOUND' ? ' is-ok' : ' is-warn'}"><i class="ont-dot ${schemeAudit?.status === 'BOUND' ? 'is-ok' : 'is-warn'}"></i>${esc(bindingText)}</span>` : ''}
        </div>
        <p class="ontology-spec-goal">${esc(content.goal)}</p>
        <div class="ontology-spec-metrics">
          <span>物理对象 <strong>${objects.length}</strong></span>
          <span>空间基准 <strong>${relations.length}</strong></span>
          <span>核心量测 <strong>${physicalQuantities.length}</strong></span>
          <span>缺陷类型 <strong>${defects.length}</strong></span>
          <span>边界与波动 <strong>${conditions.length + nuisances.length}</strong></span>
          <span class="${openItems.length ? 'is-warn' : ''}">待复核 <strong>${openItems.length}</strong></span>
        </div>
      </header>

      <section class="ontology-section">
        <header class="ontology-section-head">
          <span class="ontology-section-num">01</span>
          <h2>检测对象与空间基准</h2>
          <span class="ontology-section-sub">Objects &amp; Spatial Datum</span>
        </header>
        ${objects.length ? `
          <div class="ontology-geometry-layout">
            <div class="ontology-object-list">
              ${objects.map(o => `
                <article class="ontology-object-row">
                  <div class="ontology-row-head">
                    <h3>${esc(o.name)} ${refLinks(o)}</h3>
                    <div class="ontology-row-meta">
                      ${o.observability ? `<span>${esc(obsNames.get(o.observability.status) || o.observability.status)}</span>` : ''}
                      ${stateNotice(o)}
                    </div>
                  </div>
                  <p class="ontology-prose">${esc(o.description)}</p>
                  ${o.observability?.visualProxy ? `<div class="ontology-kv-line"><span>视觉特征</span><span>${esc(o.observability.visualProxy)}</span></div>` : ''}
                  ${o.parentId ? `<div class="ontology-kv-line"><span>所属部件</span><span>${esc(nameOf(o.parentId))}</span></div>` : ''}
                </article>
              `).join('')}
            </div>
            ${geometryBlueprintSvg(objects, relations)}
          </div>
        ` : `<div class="ontology-empty">尚未定义检测对象。</div>`}
        ${relations.map(r => `
          <div class="ontology-relation-strip">
            <div class="ontology-relation-formula">
              <span>${esc(nameOf(r.subjectId))}</span>
              <span class="ontology-relation-arrow">${esc(r.predicate)}</span>
              <span>${esc(nameOf(r.objectId))}</span>
              ${stateNotice(r)}
              ${refLinks(r)}
            </div>
            <p class="ontology-prose">${esc(r.description)}</p>
          </div>
        `).join('')}
      </section>

      <section class="ontology-section">
        <header class="ontology-section-head">
          <span class="ontology-section-num">02</span>
          <h2>判定规则与关键量测</h2>
          <span class="ontology-section-sub">Defect Criteria &amp; Measurements</span>
        </header>
        ${defects.length ? defects.map(d => {
          const linkedPhys = resolve(d.quantityIds).filter(q => !isInternalFlag(q));
          const linkedObjs = resolve(d.subjectIds);
          const linkedRels = resolve(d.relationIds);
          return `
            <article class="ontology-defect-block${isPending(d) ? ' is-warn' : ''}">
              <div class="ontology-defect-head">
                <h3>${esc(d.name)} ${refLinks(d)}</h3>
                ${stateNotice(d)}
              </div>
              <p class="ontology-prose">${esc(d.description)}</p>
              <div class="ontology-defect-context">
                ${linkedObjs.length ? `<span><strong>对象</strong>${esc(linkedObjs.map(o => o.name).join('、'))}</span>` : ''}
                ${linkedRels.length ? `<span><strong>基准关系</strong>${esc(linkedRels.map(r => r.name).join('、'))}</span>` : ''}
              </div>
              ${renderMeasurementTable(linkedPhys)}
            </article>
          `;
        }).join('') : `<div class="ontology-empty">尚未定义缺陷判定准则。</div>`}
        ${extraPhysical.length ? `
          <div>
            <div class="ontology-subhead">其他物理量测</div>
            ${renderMeasurementTable(extraPhysical)}
          </div>
        ` : ''}
      </section>

      ${categories.length ? `
        <section class="ontology-section">
          <header class="ontology-section-head">
            <span class="ontology-section-num">03</span>
            <h2>最终分类出口</h2>
            <span class="ontology-section-sub">Classification Exits</span>
          </header>
          <div class="ontology-exit-grid">
            ${categories.map(cat => {
              const dotCls = cat.quality === 'good' ? 'is-ok' : cat.quality === 'bad' ? 'is-ng' : 'is-warn';
              const qLabel = cat.quality === 'good' ? '合格' : cat.quality === 'bad' ? '不良' : '待定';
              const routes = [
                ruleCounts.has(cat.id) ? `${ruleCounts.get(cat.id)} 条判定规则` : '',
                classificationSpec?.coverage?.fallbackCategoryId === cat.id ? '兜底回落出口' : '',
                Object.values(classificationSpec?.missing || {}).includes(cat.id) ? '量测缺失归此' : ''
              ].filter(Boolean).join(' · ');
              return `
                <article class="ontology-exit-cell">
                  <div class="ontology-exit-top">
                    <span class="ontology-exit-code">${esc(cat.id)}</span>
                    <span class="ont-flag ${dotCls}"><i class="ont-dot ${dotCls}"></i>${qLabel}</span>
                  </div>
                  <h4>${esc(cat.label || cat.id)}</h4>
                  ${routes ? `<p>${esc(routes)}</p>` : ''}
                </article>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}

      <section class="ontology-section">
        <header class="ontology-section-head">
          <span class="ontology-section-num">${categories.length ? '04' : '03'}</span>
          <h2>成像边界、非缺陷波动与待复核项</h2>
          <span class="ontology-section-sub">Operating Envelope &amp; Verifications</span>
        </header>
        <div class="${nuisances.length ? 'ontology-two-col' : ''}">
          <div>
            <div class="ontology-subhead">适用成像条件</div>
            <div class="ontology-plain-list">
              ${conditions.length ? conditions.map(c => `
                <div class="ontology-plain-item">
                  <div class="ontology-row-head">
                    <h3>${esc(c.name)} ${refLinks(c)}</h3>
                    ${c.requiredForAcceptance ? '<span class="ont-tag is-ok">验收必测</span>' : '<span class="ont-tag">记录条件</span>'}
                  </div>
                  <p class="ontology-prose">${esc(c.description)}</p>
                </div>
              `).join('') : '<p class="ontology-prose">暂无记录条件。</p>'}
            </div>
          </div>
          ${nuisances.length ? `
            <div>
              <div class="ontology-subhead">非缺陷干扰波动（不判不良）</div>
              <div class="ontology-plain-list">
                ${nuisances.map(n => `
                  <div class="ontology-plain-item">
                    <div class="ontology-row-head"><h3>${esc(n.name)} ${refLinks(n)}</h3></div>
                    <p class="ontology-prose">${esc(n.description)}</p>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
        ${openItems.length ? `
          <div>
            <div class="ontology-subhead">待拍板与复核事项</div>
            <div style="display:grid;gap:8px">
              ${openItems.map(item => `
                <article class="ontology-open-box">
                  <div>
                    <h3>${esc(item.name)} ${stateNotice(item)} ${refLinks(item)}</h3>
                    <p class="ontology-prose">${esc(item.description)}</p>
                  </div>
                  ${actions.discuss ? `<button type="button" class="ontology-btn" data-action="discuss-${byId.get(item.id).index}">与 Agent 讨论</button>` : ''}
                </article>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </section>

      ${internalFlags.length ? `
        <details class="ontology-disclosure">
          <summary>算法规则布尔绑定信号（${internalFlags.length} 项 · 供算法工程师核对）</summary>
          <div class="ontology-disclosure-body">
            ${renderMeasurementTable(internalFlags)}
          </div>
        </details>
      ` : ''}

      <details class="ontology-disclosure ontology-sources-drawer">
        <summary>原始确认依据与来源记录（${sources.length} 条）</summary>
        <div class="ontology-disclosure-body">
          ${sources.map((s, i) => `
            <div class="ontology-source-row" id="${prefix}-src-${i}" tabindex="-1">
              <div class="ontology-source-id">[${i + 1}] ${esc(sourceKinds.get(s.kind) || s.kind)}</div>
              <div>
                <div class="ontology-source-ref">${esc(s.ref)}</div>
                <p class="ontology-prose">${esc(s.text)}</p>
              </div>
            </div>
          `).join('') || '<p class="ontology-prose">暂无原始记录。</p>'}
        </div>
      </details>

      ${Object.values(actions).some(Boolean) ? `
        <footer class="ontology-story-footer">
          <span>${esc(bindingText || '共同理解与当前方案状态')}</span>
          <div class="ontology-actions">
            ${actions.switchMode ? `<button type="button" class="ontology-btn is-primary" data-action="graph">查看关系图谱</button>` : ''}
            ${actions.exportHtml ? `<button type="button" class="ontology-btn" data-action="html">导出交互式 HTML 图谱</button>` : ''}
            ${actions.exportMarkdown ? `<button type="button" class="ontology-btn" data-action="markdown">导出 Markdown</button>` : ''}
          </div>
        </footer>
      ` : ''}
    </article>
  `;
}

export function renderOntologyStoryView({
  project, content, revision, statusLabel, schemeAudit, classificationSpec, onDiscuss, onEdit, onSwitchMode, onExportHtml, onExportMarkdown
} = {}) {
  const scheme = project?.purposeScheme || project?.data?.purposeScheme;
  const root = elementFrom(storyMarkup({
    content, revision, statusLabel,
    classificationSpec: classificationSpec ?? scheme?.classificationSpec,
    schemeAudit: schemeAudit ?? auditSchemeUnderstanding(project || {}, scheme),
    prefix: `ont-${++nextView}`,
    actions: {discuss: onDiscuss, edit: onEdit, switchMode: onSwitchMode, exportHtml: onExportHtml, exportMarkdown: onExportMarkdown}
  }));
  mountSources(root);
  const entries = understandingEntries(content);
  const map = {
    'discuss-missing': () => onDiscuss?.('请结合样图和资料，和我确认检测目标、观察对象、判定依据及尚未明确的条件。'),
    ledger: () => onSwitchMode?.('ledger'),
    graph: () => onSwitchMode?.('graph'),
    edit: () => onEdit?.(),
    html: () => onExportHtml?.(),
    markdown: () => onExportMarkdown?.()
  };
  root.addEventListener('click', event => {
    const act = event.target.closest('button[data-action]')?.dataset.action;
    if (!act) return;
    if (act.startsWith('discuss-') && act !== 'discuss-missing') {
      const target = entries[Number(act.slice('discuss-'.length))];
      if (target) onDiscuss?.(promptFor(target));
    } else {
      map[act]?.();
    }
  });
  return root;
}

function mountSources(root) {
  const drawer = root?.querySelector('.ontology-sources-drawer');
  if (!drawer) return;
  const rows = drawer.querySelectorAll('[id]');
  root.addEventListener('click', event => {
    const link = event.target.closest('[data-source]');
    if (!link) return;
    const row = rows[Number(link.dataset.source)];
    if (!row) return;
    event.preventDefault();
    drawer.open = true;
    row.focus();
    row.scrollIntoView({block: 'nearest'});
  });
}

/* ============================================================================
   CLEAN 3-LANE TECHNICAL SCHEMATIC GRAPH (Zero redundant spaghetti!)
   ============================================================================ */
const lanes = [
  {kind: 'objects', num: '01', label: '物理对象与基准', x: 24, width: 210},
  {kind: 'quantities', num: '02', label: '核心视觉量测', x: 288, width: 224},
  {kind: 'defects', num: '03', label: '缺陷与判定', x: 566, width: 210}
];
const svgWidth = 800;
const graphTop = 44;
const nodeHeight = 46;
const nodeGap = 12;

function buildGraphModel(content, {showInternalFlags = false} = {}) {
  if (!lanes.some(({kind}) => content?.[kind]?.length)) return null;
  const rawEntries = understandingEntries(content);
  const hiddenFlagIds = new Set(
    showInternalFlags ? [] : rawEntries.filter(isInternalFlag).map(e => e.id)
  );
  const entries = rawEntries.filter(e => !hiddenFlagIds.has(e.id));
  const byId = new Map(entries.map((entry, idx) => [entry.id, idx]));
  const groups = new Map();
  entries.forEach((e, idx) => {
    if (!groups.has(e.kind)) groups.set(e.kind, []);
    groups.get(e.kind).push(idx);
  });

  const relsBySub = new Map();
  for (const idx of groups.get('relations') || []) {
    const subId = entries[idx].subjectId;
    if (!relsBySub.has(subId)) relsBySub.set(subId, []);
    relsBySub.get(subId).push(idx);
  }

  const boxes = new Map();
  let laneBottom = graphTop;
  let track = 0;
  for (const {kind, x, width} of lanes) {
    let y = graphTop;
    for (const idx of groups.get(kind) || []) {
      boxes.set(idx, {x, y, width, height: nodeHeight, style: 'node'});
      y += nodeHeight + nodeGap;
      if (kind === 'objects') {
        for (const relIdx of relsBySub.get(entries[idx].id) || []) {
          boxes.set(relIdx, {x: x + 16, y: y - 4, width: width - 16, height: 26, style: 'relation', track: track++});
          y += 34;
        }
      }
    }
    laneBottom = Math.max(laneBottom, y - nodeGap);
  }

  // Build clean edges — suppress redundant direct object -> defect bypass edges
  // whenever that object already reaches the defect via a displayed quantity!
  const edges = [];
  const edgeSeen = new Set();
  const pushEdge = (from, to, route) => {
    if (from === undefined || to === undefined || from === to) return;
    const key = `${from}->${to}`;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    edges.push({from, to, route});
  };

  for (const [idx, e] of entries.entries()) {
    if (e.kind === 'objects') {
      if (byId.has(e.parentId)) pushEdge(byId.get(e.parentId), idx, 'relation');
    } else if (e.kind === 'relations') {
      if (byId.has(e.subjectId)) pushEdge(byId.get(e.subjectId), idx, 'relation');
      if (byId.has(e.objectId)) pushEdge(idx, byId.get(e.objectId), 'relation');
    } else if (e.kind === 'quantities') {
      for (const id of [...list(e.subjectIds), ...list(e.referenceIds)]) {
        if (byId.has(id)) pushEdge(byId.get(id), idx, 'lane');
      }
      if (e.relationId && byId.has(e.relationId)) pushEdge(byId.get(e.relationId), idx, 'lane');
    } else if (e.kind === 'defects') {
      const visibleQtyIds = list(e.quantityIds).filter(id => byId.has(id));
      const coveredObjects = new Set();
      const coveredRelations = new Set();
      for (const qId of visibleQtyIds) {
        const q = entries[byId.get(qId)];
        pushEdge(byId.get(qId), idx, 'lane');
        for (const oid of [...list(q.subjectIds), ...list(q.referenceIds)]) coveredObjects.add(oid);
        if (q.relationId) coveredRelations.add(q.relationId);
      }
      // Only add direct bypass if an object/relation has NO visible quantity bridging it
      for (const oid of list(e.subjectIds)) {
        if (!coveredObjects.has(oid) && byId.has(oid)) pushEdge(byId.get(oid), idx, 'bypass');
      }
      for (const rid of list(e.relationIds)) {
        if (!coveredRelations.has(rid) && byId.has(rid)) pushEdge(byId.get(rid), idx, 'bypass');
      }
    } else {
      for (const aid of list(e.aboutIds)) {
        if (byId.has(aid)) pushEdge(byId.get(aid), idx, 'context');
      }
    }
  }

  const hasBypass = edges.some(ed => ed.route === 'bypass');
  const bandTop = laneBottom + (hasBypass ? 38 : 22);
  const contextIndices = ['conditions', 'nuisanceFactors', 'questions'].flatMap(k => groups.get(k) || []);
  contextIndices.forEach((idx, pos) => {
    boxes.set(idx, {
      x: 24 + (pos % 4) * 190,
      y: bandTop + 26 + Math.floor(pos / 4) * 44,
      width: 180,
      height: 36,
      style: 'context'
    });
  });
  const height = contextIndices.length
    ? bandTop + 26 + Math.ceil(contextIndices.length / 4) * 44 + 14
    : bandTop + 10;

  return {
    entries,
    edges,
    boxes,
    laneBottom,
    bandTop,
    hasContext: contextIndices.length > 0,
    hiddenFlagCount: hiddenFlagIds.size,
    height
  };
}

function edgePath(edge, model) {
  const {from, to, route} = edge;
  const a = model.boxes.get(from);
  const b = model.boxes.get(to);
  if (route === 'context' || !a || !b) return '';
  const y1 = a.y + a.height / 2;
  const y2 = b.y + b.height / 2;
  if (route === 'relation') {
    const gutter = 9 + ((a.track ?? b.track ?? 0) % 3) * 4;
    const bend = Math.min(10, Math.abs(y2 - y1) / 2);
    const dir = Math.sign(y2 - y1) || 1;
    return `M${a.x} ${y1}H${gutter + 5}Q${gutter} ${y1} ${gutter} ${y1 + dir * bend}V${y2 - dir * bend}Q${gutter} ${y2} ${gutter + 5} ${y2}H${b.x}`;
  }
  const x1 = a.x + a.width;
  const x2 = b.x;
  if (route === 'bypass') {
    const left = 250;
    const right = 550;
    const bottom = model.laneBottom + 16;
    return `M${x1} ${y1}H${left - 6}Q${left} ${y1} ${left} ${y1 + 6}V${bottom - 6}Q${left} ${bottom} ${left + 6} ${bottom}H${right - 6}Q${right} ${bottom} ${right} ${bottom - 6}V${y2 + 6}Q${right} ${y2} ${x2} ${y2}`;
  }
  const mid = (x1 + x2) / 2;
  return `M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-CN', {granularity: 'grapheme'}) : null;
function wrapText(text, maxChars, maxLines) {
  const clean = String(text || '').replace(/\s+/gu, ' ').trim();
  const chars = segmenter ? Array.from(segmenter.segment(clean), s => s.segment) : Array.from(clean);
  const lines = [];
  for (let i = 0; i < maxLines && chars.length; i++) {
    const cut = i === maxLines - 1 && chars.length > maxChars;
    let take = cut ? maxChars - 1 : maxChars;
    // Prevent orphan closing punctuation on next line
    if (!cut && chars.length === take + 1 && /[）)】》」。，]/.test(chars[take])) take += 1;
    lines.push(chars.splice(0, take).join('').trim() + (cut ? '…' : ''));
  }
  return lines;
}

function renderSvgNode(entry, idx, box) {
  const {x, y, width, height, style} = box;
  const state = stateNames.has(entry.state) ? entry.state : 'unresolved';
  const rawLabel = style === 'relation' ? (entry.predicate || entry.name) : entry.name;
  const fontSize = style === 'node' ? 12 : 11;
  const lh = 14.5;
  const showUnit = style === 'node' && entry.kind === 'quantities' && entry.unit;
  const textW = width - 22;
  const maxChars = Math.max(8, Math.floor(textW / (fontSize * 1.02)));
  const lines = wrapText(rawLabel, maxChars, style === 'relation' || showUnit ? 1 : 2);
  const startY = showUnit ? 19 : ((height - lines.length * lh) / 2 + 11);
  const aria = `${kindNames[entry.kind]}，${entry.name}，${stateNames.get(state)}`;
  return `
    <g class="ontology-graph-node tone-${kindTones[entry.kind]} state-${state} shape-${style}"
       transform="translate(${x} ${y})" data-node="${idx}" role="button" tabindex="0"
       aria-pressed="false" aria-label="${esc(aria)}">
      <title>${esc(entry.name)}：${esc(entry.description)}</title>
      <rect class="ont-node-box" width="${width}" height="${height}" rx="3"/>
      <rect class="ont-node-rail" x="0.5" y="0.5" width="3" height="${height - 1}" rx="1.5"/>
      <svg x="12" width="${textW}" height="${height}" overflow="hidden" aria-hidden="true">
        <text class="ont-node-title" font-size="${fontSize}">
          ${lines.map((line, row) => `<tspan x="0" y="${startY + row * lh}">${esc(line)}</tspan>`).join('')}
        </text>
        ${showUnit ? `<text class="ont-node-sub" x="0" y="36">${esc(entry.unit)}</text>` : ''}
      </svg>
    </g>
  `;
}

function graphMarkup(model, prefix, {showInternalFlags = false, allowFlagToggle = false} = {}) {
  if (!model) {
    return `<section class="ontology-graph-shell" lang="zh-CN"><div class="ontology-empty">记录物理对象、量测或缺陷后，这里会生成交互式关系图谱。</div></section>`;
  }
  const {entries, edges, boxes, height, bandTop, hasContext, hiddenFlagCount} = model;
  return `
    <section class="ontology-graph-shell" lang="zh-CN" aria-label="本体关系与判定图谱">
      <div class="ontology-graph-bar">
        <div class="ontology-graph-keys">
          <span class="ontology-graph-key"><i class="ontology-key-rail is-obj"></i>物理对象 / 基准</span>
          <span class="ontology-graph-key"><i class="ontology-key-rail is-qty"></i>视觉量测</span>
          <span class="ontology-graph-key"><i class="ontology-key-rail is-def"></i>缺陷判定</span>
          <span class="ontology-graph-key"><i class="ontology-key-rail is-warn"></i>待拍板 / 虚线</span>
        </div>
        <div class="ontology-graph-controls">
          ${allowFlagToggle && (hiddenFlagCount > 0 || showInternalFlags) ? `
            <label class="ontology-graph-toggle">
              <input type="checkbox" data-toggle-flags ${showInternalFlags ? 'checked' : ''}>
              <span>显示内部布尔开关</span>
            </label>
          ` : ''}
          <button type="button" class="ontology-btn" data-reset disabled>重置高亮</button>
        </div>
      </div>
      <div class="ontology-graph-frame" tabindex="0" role="region" aria-label="交互式本体关系图谱画布">
        <svg class="ontology-graph-canvas" viewBox="0 0 ${svgWidth} ${height}" width="${svgWidth}" height="${height}" role="group" aria-label="本体关系图谱">
          <defs>
            <marker id="${prefix}-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path class="ont-arrow" d="M0 1 7 4 0 7z"/>
            </marker>
            <marker id="${prefix}-arr-on" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto">
              <path class="ont-arrow is-connected" d="M0 1 7 4 0 7z"/>
            </marker>
          </defs>
          ${lanes.map(({kind, num, label, x, width}) => `
            <g>
              <text class="ont-lane-num" x="${x}" y="22">${num}</text>
              <text class="ont-lane-title" x="${x + 20}" y="22">${label}</text>
              <text class="ont-lane-num" x="${x + width}" y="22" text-anchor="end">${entries.filter(e => e.kind === kind).length}</text>
              <line class="ont-lane-rule" x1="${x}" y1="31" x2="${x + width}" y2="31"/>
            </g>
          `).join('')}
          ${hasContext ? `
            <line class="ont-band-rule" x1="24" y1="${bandTop}" x2="776" y2="${bandTop}"/>
            <text class="ont-band-title" x="24" y="${bandTop + 17}">成像边界、非缺陷波动与待复核项</text>
          ` : ''}
          <g aria-hidden="true">
            ${edges.map((ed, i) => {
              const d = edgePath(ed, model);
              if (!d) return '';
              const dashed = isPending(entries[ed.from]) || isPending(entries[ed.to]);
              return `<path class="ontology-graph-edge${dashed ? ' is-dashed' : ''}" data-edge="${i}" d="${d}" marker-end="url(#${prefix}-arr)"/>`;
            }).join('')}
          </g>
          ${[...boxes].map(([idx, box]) => renderSvgNode(entries[idx], idx, box)).join('')}
        </svg>
      </div>
      <div class="ontology-graph-inspector" aria-live="polite" aria-label="选中节点详情">
        <p class="ontology-inspector-empty">点击图中任意对象、量测或缺陷节点，可追踪其上下游因果链路并查看完整说明。</p>
      </div>
    </section>
  `;
}

function interactionPayload(model, prefix) {
  if (!model) return null;
  return {
    prefix,
    entries: model.entries.map(e => ({
      id: e.id,
      kind: e.kind,
      name: e.name,
      description: e.description,
      category: kindNames[e.kind] || e.kind,
      dot: kindDot[e.kind] || '',
      status: stateNames.get(e.state) || '未明确',
      isWarn: isPending(e),
      visibility: obsNames.get(e.observability?.status) || '',
      proxy: e.observability?.visualProxy || '',
      predicate: e.predicate || '',
      unit: e.unit || '',
      required: e.requiredForAcceptance
    })),
    links: model.edges.map(({from, to}) => [from, to])
  };
}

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

  const mk = (tag, text, cls) => {
    const n = root.ownerDocument.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const mkBtn = (label, cls, fn) => {
    const b = mk('button', label, cls);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };

  function renderJumps(label, indexSet) {
    const row = mk('div', null, 'ontology-jump-group');
    row.append(mk('span', label));
    for (const idx of indexSet) {
      const target = entries[idx];
      const b = mk('button', null, 'ontology-jump-btn');
      b.type = 'button';
      b.append(mk('i', null, 'ont-dot ' + target.dot), root.ownerDocument.createTextNode(target.name));
      b.addEventListener('click', () => {
        select(idx);
        inspector.querySelector('h3')?.focus({preventScroll: true});
      });
      row.append(b);
    }
    return row;
  }

  function renderInspector() {
    if (selected === null) {
      inspector.replaceChildren(placeholder);
      return;
    }
    const item = entries[selected];
    const head = mk('div', null, 'ontology-inspector-head');
    const h3 = mk('h3', item.name);
    h3.tabIndex = -1;
    const meta = mk('div', null, 'ontology-row-meta');
    const cat = mk('span', null, 'ont-flag');
    cat.append(mk('i', null, 'ont-dot ' + item.dot), root.ownerDocument.createTextNode(item.category));
    meta.append(cat);
    if (item.isWarn) meta.append(mk('span', item.status, 'ont-tag is-warn'));
    head.append(h3, meta);

    const frag = [head, mk('p', item.description, 'ontology-prose')];
    const fields = [
      ['关系语义', item.predicate],
      ['可见性', item.visibility],
      ['视觉特征', item.proxy],
      ['单位', item.unit],
      ['验收覆盖', item.required === true ? '验收必测' : item.required === false ? '记录条件' : '']
    ].filter(([, v]) => Boolean(v));
    if (fields.length) {
      const dl = mk('dl', null, 'ontology-inspector-fields');
      for (const [k, v] of fields) {
        const div = mk('div');
        div.append(mk('dt', k), mk('dd', v));
        dl.append(div);
      }
      frag.push(dl);
    }
    if (upstream[selected].size) frag.push(renderJumps('上游依据', upstream[selected]));
    if (downstream[selected].size) frag.push(renderJumps('下游影响', downstream[selected]));
    if (onDiscuss || onEdit) {
      const acts = mk('div', null, 'ontology-actions');
      if (onDiscuss) acts.append(mkBtn('与 Agent 讨论此项', 'ontology-btn is-primary', () => onDiscuss(item)));
      if (onEdit) acts.append(mkBtn('编辑此项', 'ontology-btn', () => onEdit(item.kind, item.id)));
      frag.push(acts);
    }
    inspector.replaceChildren(...frag);
  }

  function select(idx) {
    selected = idx;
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
      edge.setAttribute('marker-end', 'url(#' + prefix + (active ? '-arr-on)' : '-arr)'));
    }
    if (reset) reset.disabled = selected === null;
    renderInspector();
  }

  root.addEventListener('click', event => {
    const node = event.target.closest('[data-node]');
    if (node) {
      select(Number(node.dataset.node));
      return;
    }
    if (event.target.closest('[data-reset]')) {
      const prev = root.querySelector('.ontology-graph-node.is-selected');
      select(null);
      prev?.focus({preventScroll: true});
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
  const host = document.createElement('div');
  let showInternalFlags = false;
  const draw = () => {
    const model = buildGraphModel(content, {showInternalFlags});
    const prefix = `ont-${++nextView}`;
    const view = elementFrom(graphMarkup(model, prefix, {showInternalFlags, allowFlagToggle: true}));
    mountGraph(view, interactionPayload(model, prefix), onDiscuss && (item => onDiscuss(promptFor(item))), onEdit);
    const toggle = view.querySelector('[data-toggle-flags]');
    if (toggle) {
      toggle.addEventListener('change', () => {
        showInternalFlags = toggle.checked;
        draw();
      });
    }
    host.replaceChildren(view);
  };
  draw();
  return host;
}

function inlineJson(data) {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, ch =>
    '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function buildStandaloneOntologyHtml({projectName, content, revision, statusLabel, classificationSpec} = {}) {
  const model = buildGraphModel(content, {showInternalFlags: false});
  const prefix = 'ont-export';
  const now = new Date();
  const ts = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'medium', timeStyle: 'short', hour12: false}).format(now);
  const title = projectName || '视觉检测项目本体规格';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · 项目本体规格与图谱</title>
<style>${standaloneStyles}</style>
</head>
<body class="ontology-export">
<main class="ontology-export-page">
  <header class="ontology-export-masthead">
    <div>
      <div class="ontology-export-doc-code">AGENTCV · PROJECT ONTOLOGY SPECIFICATION</div>
      <h1>${esc(title)}</h1>
      <div class="ontology-export-sub">
        <span class="ont-mono">Revision v${revision ?? 0}</span>
        ${statusLabel ? `<span>${esc(statusLabel)}</span>` : ''}
        <span>导出时间 ${esc(ts)}</span>
      </div>
    </div>
    <button type="button" class="ontology-btn" data-print>打印 / 存为 PDF</button>
  </header>
  <section class="ontology-section">
    <header class="ontology-section-head">
      <span class="ontology-section-num">00</span>
      <h2>本体因果与判定图谱</h2>
      <span class="ontology-section-sub">Interactive Causal Schematic</span>
    </header>
    ${graphMarkup(model, prefix, {showInternalFlags: false, allowFlagToggle: false})}
  </section>
  ${storyMarkup({content, revision, statusLabel, classificationSpec, prefix})}
</main>
<script>
(${mountGraph.toString()})(document.querySelector('.ontology-graph-shell'), ${inlineJson(interactionPayload(model, prefix))});
(${mountSources.toString()})(document.querySelector('.ontology-story'));
document.querySelector('[data-print]')?.addEventListener('click', () => window.print());
</script>
</body>
</html>`;
}
