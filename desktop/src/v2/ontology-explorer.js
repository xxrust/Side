import ELK from 'elkjs/lib/elk.bundled.js';
import {understandingEntries} from '../project-understanding.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const elk = new ELK();

export const ONTOLOGY_KIND_META = {
  objects: {label: '物理对象', short: '对象', tone: 'object'},
  relations: {label: '空间关系', short: '关系', tone: 'relation'},
  quantities: {label: '视觉量测', short: '量测', tone: 'quantity'},
  defects: {label: '缺陷判定', short: '缺陷', tone: 'defect'},
  conditions: {label: '适用条件', short: '条件', tone: 'condition'},
  nuisanceFactors: {label: '干扰因子', short: '干扰', tone: 'nuisance'},
  questions: {label: '未决问题', short: '未决', tone: 'question'},
};

export const ONTOLOGY_STATE_META = {
  known: {label: '已确认', short: '已知', tone: 'known'},
  assumed: {label: '待拍板假设', short: '假设', tone: 'assumed'},
  unresolved: {label: '未明确', short: '未决', tone: 'unresolved'},
  refuted: {label: '已否定', short: '否定', tone: 'refuted'},
};

const OBS_LABELS = {
  visible: '直接可见',
  estimated: '遮挡推估',
  ambiguous: '存在歧义',
  not_observed: '当前不可见',
};

const SCOPE_LABELS = {
  core_ontology: '核心本体',
  domain_pack: '领域包',
  project: '项目级',
};

const SOURCE_KIND_LABELS = {
  human: '人工确认',
  document: '参考文档',
  agent: 'Agent 提议',
  sim_spec: '仿真规范',
};

const AUDIT_META = {
  BOUND: {label: '方案已绑定', tone: 'ok'},
  UNBOUND: {label: '未绑定方案', tone: 'warn'},
  NEEDS_REVIEW: {label: '需重新核对', tone: 'error'},
  MISSING: {label: '尚未定版', tone: 'muted'},
  NONE: {label: '无方案', tone: 'muted'},
};

const CARD_W = 264;
const CARD_HEADER_H = 42;
const ROW_H = 29;
const CARD_PAD_Y = 10;
const GROUP_PAD_SIDE = 24;
const GROUP_PAD_BOTTOM = 24;
const EDGE_LABEL_W = 132;
const EDGE_LABEL_H = 24;

const arr = value => (Array.isArray(value) ? value : []);
const isPendingState = state => state === 'assumed' || state === 'unresolved';

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '' && text != null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

/** Strip trailing verbose parenthetical annotations for crisp card rows (full text stays in tooltip & Inspector). */
function compactName(text, max = 22) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  const stripped = raw.replace(/[（(][^（）()]{3,}[）)]\s*$/u, '').trim() || raw;
  return stripped.length <= max ? stripped : stripped.slice(0, Math.max(1, max - 1)) + '…';
}

function shortText(text, max = 11) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(1, max - 1)) + '…';
}

function orderObjectsHierarchy(objects) {
  const byId = new Map(objects.map(o => [o.id, o]));
  const children = new Map();
  const roots = [];
  for (const obj of objects) {
    if (obj.parentId && byId.has(obj.parentId) && obj.parentId !== obj.id) {
      if (!children.has(obj.parentId)) children.set(obj.parentId, []);
      children.get(obj.parentId).push(obj);
    } else {
      roots.push(obj);
    }
  }
  const ordered = [];
  const visited = new Set();
  const walk = (node, depth) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push({entry: node, depth});
    for (const child of children.get(node.id) || []) walk(child, Math.min(depth + 1, 3));
  };
  for (const root of roots) walk(root, 0);
  for (const obj of objects) walk(obj, 0);
  return ordered;
}

function roundedOrthogonalPath(points, radius = 8) {
  if (!points || points.length < 2) return '';
  const pts = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) > 0.5) pts.push(points[i]);
  }
  if (pts.length < 2) return '';
  let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r < 1) {
      d += ` L${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
      continue;
    }
    const ax = p1.x - ((p1.x - p0.x) / d1) * r;
    const ay = p1.y - ((p1.y - p0.y) / d1) * r;
    const bx = p1.x + ((p2.x - p1.x) / d2) * r;
    const by = p1.y + ((p2.y - p1.y) / d2) * r;
    d += ` L${ax.toFixed(1)} ${ay.toFixed(1)} Q${p1.x.toFixed(1)} ${p1.y.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export function buildOntologyErdModel(content, {pending = null} = {}) {
  const entries = understandingEntries(content);
  const byId = new Map(entries.map(e => [e.id, e]));
  const sources = arr(content?.sources);
  const sourcesById = new Map(sources.map(s => [s.id, s]));

  const diffAdded = new Set(pending?.baseRevision === 0 ? entries.map(e => e.id) : arr(pending?.impact?.added));
  const diffChanged = new Set(pending?.baseRevision === 0 ? [] : arr(pending?.impact?.changed));

  const kindCounts = {};
  for (const k of Object.keys(ONTOLOGY_KIND_META)) kindCounts[k] = 0;
  const stateCounts = {known: 0, assumed: 0, unresolved: 0, refuted: 0};
  for (const e of entries) {
    kindCounts[e.kind] = (kindCounts[e.kind] || 0) + 1;
    if (Object.hasOwn(stateCounts, e.state)) stateCounts[e.state] += 1;
  }

  const objects = entries.filter(e => e.kind === 'objects');
  const relations = entries.filter(e => e.kind === 'relations');
  const quantities = entries.filter(e => e.kind === 'quantities');
  const defects = entries.filter(e => e.kind === 'defects');
  const conditions = entries.filter(e => e.kind === 'conditions');
  const nuisanceFactors = entries.filter(e => e.kind === 'nuisanceFactors');
  const questions = entries.filter(e => e.kind === 'questions');

  const objectById = new Map(objects.map(o => [o.id, o]));
  const childrenByParent = new Map();
  const depths = new Map();
  for (const {entry, depth} of orderObjectsHierarchy(objects)) depths.set(entry.id, depth);
  for (const obj of objects) {
    if (obj.parentId && objectById.has(obj.parentId) && obj.parentId !== obj.id) {
      if (!childrenByParent.has(obj.parentId)) childrenByParent.set(obj.parentId, []);
      childrenByParent.get(obj.parentId).push(obj);
    }
  }
  const groupIds = new Set([...childrenByParent.keys()]);

  const isAncestor = (ancId, nodeId) => {
    let cur = objectById.get(nodeId)?.parentId;
    const seen = new Set([nodeId]);
    while (cur && !seen.has(cur)) {
      if (cur === ancId) return true;
      seen.add(cur);
      cur = objectById.get(cur)?.parentId;
    }
    return false;
  };

  // Full causal adjacency across all 7 sections
  const upstream = new Map(entries.map(e => [e.id, new Set()]));
  const downstream = new Map(entries.map(e => [e.id, new Set()]));
  const linkCausal = (fromId, toId) => {
    if (!fromId || !toId || fromId === toId || !byId.has(fromId) || !byId.has(toId)) return;
    upstream.get(toId).add(fromId);
    downstream.get(fromId).add(toId);
  };
  for (const e of entries) {
    if (e.kind === 'objects' && e.parentId) linkCausal(e.parentId, e.id);
    else if (e.kind === 'relations') {
      linkCausal(e.subjectId, e.id);
      linkCausal(e.id, e.objectId);
    } else if (e.kind === 'quantities') {
      for (const sid of arr(e.subjectIds)) linkCausal(sid, e.id);
      for (const rid of arr(e.referenceIds)) linkCausal(rid, e.id);
      if (e.relationId) linkCausal(e.relationId, e.id);
    } else if (e.kind === 'defects') {
      for (const sid of arr(e.subjectIds)) linkCausal(sid, e.id);
      for (const qid of arr(e.quantityIds)) linkCausal(qid, e.id);
      for (const rid of arr(e.relationIds)) linkCausal(rid, e.id);
    } else {
      for (const aid of arr(e.aboutIds)) linkCausal(aid, e.id);
    }
  }

  const cardFields = new Map(objects.map(o => [o.id, {
    quantities: [],
    defects: [],
    structuralRelations: [],
    referencedByQuantities: [],
    incomingRelations: [],
  }]));

  for (const qty of quantities) {
    for (const rid of arr(qty.referenceIds)) {
      if (cardFields.has(rid)) cardFields.get(rid).referencedByQuantities.push(qty);
    }
    const subs = arr(qty.subjectIds).filter(id => cardFields.has(id));
    const leafSubs = subs.filter(id => !groupIds.has(id));
    for (const oid of (leafSubs.length ? leafSubs : subs)) cardFields.get(oid).quantities.push(qty);
  }

  for (const def of defects) {
    const subs = arr(def.subjectIds).filter(id => cardFields.has(id));
    const groupOwners = subs.filter(id => groupIds.has(id));
    let owners;
    if (groupOwners.length && subs.length > 2) {
      owners = groupOwners;
    } else {
      const refOnly = new Set();
      for (const qid of arr(def.quantityIds)) {
        const q = byId.get(qid);
        if (!q) continue;
        const qSubs = new Set(arr(q.subjectIds));
        for (const rid of arr(q.referenceIds)) if (!qSubs.has(rid)) refOnly.add(rid);
      }
      const primary = subs.filter(id => !refOnly.has(id));
      owners = primary.length ? primary : subs;
    }
    for (const oid of owners) cardFields.get(oid).defects.push(def);
  }

  const relationEdges = [];
  for (const rel of relations) {
    if (!cardFields.has(rel.subjectId) || !cardFields.has(rel.objectId)) continue;
    if (isAncestor(rel.objectId, rel.subjectId)) {
      cardFields.get(rel.objectId).structuralRelations.push(rel);
      continue;
    }
    if (isAncestor(rel.subjectId, rel.objectId)) {
      cardFields.get(rel.subjectId).structuralRelations.push(rel);
      continue;
    }
    cardFields.get(rel.objectId).incomingRelations.push(rel);
    relationEdges.push({
      id: rel.id,
      from: rel.subjectId,
      to: rel.objectId,
      entry: rel,
      label: shortText(rel.predicate || rel.name, 10),
    });
  }

  // Exact deterministic card dimensions (no noisy footers or redundant sub-headers)
  const cardSizes = new Map();
  for (const obj of objects) {
    const fields = cardFields.get(obj.id);
    if (groupIds.has(obj.id)) {
      cardSizes.set(obj.id, {isGroup: true, headerHeight: 46});
    } else {
      const rowCount = fields.quantities.length + fields.defects.length;
      const bodyH = rowCount > 0 ? rowCount * ROW_H + CARD_PAD_Y : 38;
      cardSizes.set(obj.id, {isGroup: false, width: CARD_W, height: CARD_HEADER_H + bodyH});
    }
  }

  const resolveObjectOwners = entryId => {
    const e = byId.get(entryId);
    if (!e) return [];
    if (e.kind === 'objects') return [e.id];
    if (e.kind === 'relations') return [e.subjectId, e.objectId].filter(id => cardFields.has(id));
    if (e.kind === 'quantities' || e.kind === 'defects') return arr(e.subjectIds).filter(id => cardFields.has(id));
    return [];
  };

  const hostCardsForEntry = id => {
    const e = byId.get(id);
    if (!e) return [];
    if (e.kind === 'objects') return [e.id];
    const hosts = [];
    for (const [oid, f] of cardFields) {
      if (f.quantities.some(x => x.id === id) || f.defects.some(x => x.id === id) || f.structuralRelations.some(x => x.id === id)) {
        hosts.push(oid);
      }
    }
    if (hosts.length) return hosts;
    if (e.kind === 'relations') return [e.subjectId, e.objectId].filter(x => cardFields.has(x));
    return resolveObjectOwners(id);
  };

  function causalClosure(selectedId) {
    if (!selectedId || !byId.has(selectedId)) return null;
    const ancestors = new Set([selectedId]);
    for (const id of ancestors) for (const prev of upstream.get(id) || []) ancestors.add(prev);
    const descendants = new Set([selectedId]);
    for (const id of descendants) for (const next of downstream.get(id) || []) descendants.add(next);
    const connected = new Set([...ancestors, ...descendants]);
    const activeCards = new Set();
    for (const id of connected) if (objectById.has(id)) activeCards.add(id);
    for (const oid of hostCardsForEntry(selectedId)) activeCards.add(oid);
    const sel = byId.get(selectedId);
    const referenceArcs = [];
    if (sel?.kind === 'quantities') {
      const subs = hostCardsForEntry(selectedId);
      for (const rid of arr(sel.referenceIds)) {
        if (!objectById.has(rid)) continue;
        activeCards.add(rid);
        for (const sid of subs) if (sid !== rid) referenceArcs.push({from: sid, to: rid});
      }
    }
    return {selectedId, ancestors, descendants, connected, activeCards, referenceArcs};
  }

  return {
    entries,
    byId,
    sources,
    sourcesById,
    objects,
    objectById,
    relations,
    quantities,
    defects,
    conditions,
    nuisanceFactors,
    questions,
    childrenByParent,
    groupIds,
    depths,
    cardFields,
    cardSizes,
    relationEdges,
    upstream,
    downstream,
    kindCounts,
    stateCounts,
    diffAdded,
    diffChanged,
    hostCardsForEntry,
    causalClosure,
  };
}

/**
 * Widescreen-friendly ELKjs DOWN orthogonal compound layout:
 * Places measured objects horizontally in the upper tier and shared datum/reference
 * objects cleanly underneath, fitting desktop screens near 100% native scale.
 */
export async function layoutOntologyErd(content, {pending = null} = {}) {
  const model = buildOntologyErdModel(content, {pending});
  if (!model.objects.length) {
    return {model, width: 640, height: 220, containers: [], cards: [], edges: []};
  }

  const sharedOptions = {
    'elk.algorithm': 'layered',
    'elk.direction': 'DOWN',
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
    'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
    'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
    'elk.spacing.nodeNode': '32',
    'elk.layered.spacing.nodeNodeBetweenLayers': '84',
    'elk.spacing.edgeNode': '24',
    'elk.spacing.edgeEdge': '18',
    'elk.edgeLabels.placement': 'CENTER',
    'elk.spacing.edgeLabel': '8',
  };

  const buildElkNode = obj => {
    const size = model.cardSizes.get(obj.id);
    const children = model.childrenByParent.get(obj.id) || [];
    if (size.isGroup && children.length) {
      return {
        id: obj.id,
        layoutOptions: {
          ...sharedOptions,
          'elk.padding': `[top=${size.headerHeight + 16},left=${GROUP_PAD_SIDE},bottom=${GROUP_PAD_BOTTOM},right=${GROUP_PAD_SIDE}]`,
        },
        children: children.map(buildElkNode),
      };
    }
    return {id: obj.id, width: size.width || CARD_W, height: size.height || 88};
  };

  const rootObjects = model.objects.filter(o => !o.parentId || !model.objectById.has(o.parentId) || o.parentId === o.id);
  const parentOf = id => {
    const p = model.objectById.get(id)?.parentId;
    return p && model.objectById.has(p) && p !== id ? p : null;
  };
  const ancestorChain = id => {
    const chain = [];
    let cur = parentOf(id);
    const seen = new Set([id]);
    while (cur && !seen.has(cur)) { chain.push(cur); seen.add(cur); cur = parentOf(cur); }
    return chain;
  };
  const lcaOf = (a, b) => {
    const setA = new Set(ancestorChain(a));
    for (const p of ancestorChain(b)) if (setA.has(p)) return p;
    return null;
  };

  const edgesByContainer = new Map();
  for (const edge of model.relationEdges) {
    const owner = lcaOf(edge.from, edge.to) || '__root__';
    if (!edgesByContainer.has(owner)) edgesByContainer.set(owner, []);
    edgesByContainer.get(owner).push({
      id: edge.id,
      sources: [edge.from],
      targets: [edge.to],
      labels: [{text: edge.label, width: EDGE_LABEL_W, height: EDGE_LABEL_H}],
    });
  }

  const attachEdges = node => {
    if (node.children) {
      node.edges = edgesByContainer.get(node.id) || [];
      for (const child of node.children) attachEdges(child);
    }
  };

  const graph = {
    id: '__root__',
    layoutOptions: {...sharedOptions, 'elk.padding': '[top=18,left=18,bottom=18,right=18]'},
    children: rootObjects.map(buildElkNode),
    edges: edgesByContainer.get('__root__') || [],
  };
  for (const child of graph.children) attachEdges(child);

  const laidOut = await elk.layout(graph);

  const containers = [];
  const cards = [];
  const edgeGeometries = new Map();

  const collect = (node, ox, oy) => {
    for (const edge of node.edges || []) {
      const sections = (edge.sections || []).map(sec => ({
        points: [sec.startPoint, ...(sec.bendPoints || []), sec.endPoint].map(p => ({x: p.x + ox, y: p.y + oy})),
      }));
      const lbl = edge.labels?.[0];
      edgeGeometries.set(edge.id, {
        sections,
        labelBox: lbl ? {x: lbl.x + ox, y: lbl.y + oy, width: lbl.width, height: lbl.height} : null,
      });
    }
    for (const child of node.children || []) {
      const absX = ox + (child.x || 0);
      const absY = oy + (child.y || 0);
      const entry = model.objectById.get(child.id);
      const size = model.cardSizes.get(child.id);
      if (size?.isGroup) {
        containers.push({
          id: child.id,
          entry,
          x: absX,
          y: absY,
          width: child.width || 400,
          height: child.height || 240,
          headerHeight: size.headerHeight,
          fields: model.cardFields.get(child.id),
        });
        collect(child, absX, absY);
      } else {
        cards.push({
          id: child.id,
          entry,
          x: absX,
          y: absY,
          width: child.width || CARD_W,
          height: child.height || 88,
          fields: model.cardFields.get(child.id),
        });
      }
    }
  };
  collect(laidOut, 0, 0);

  const edges = model.relationEdges.map(edge => {
    const geom = edgeGeometries.get(edge.id);
    const points = geom?.sections?.[0]?.points || [];
    return {
      ...edge,
      points,
      path: roundedOrthogonalPath(points, 8),
      labelBox: geom?.labelBox || null,
    };
  });

  return {
    model,
    width: Math.max(560, Math.ceil((laidOut.width || 800) + 12)),
    height: Math.max(300, Math.ceil((laidOut.height || 420) + 12)),
    containers,
    cards,
    edges,
  };
}

export const buildOntologyGraphModel = buildOntologyErdModel;

function quoteForEntry(entry, byId) {
  const meta = ONTOLOGY_KIND_META[entry.kind];
  const extras = [];
  if (entry.kind === 'relations') {
    const s = byId.get(entry.subjectId)?.name || entry.subjectId;
    const o = byId.get(entry.objectId)?.name || entry.objectId;
    extras.push(`${s} —[${entry.predicate}]→ ${o}`);
  }
  if (entry.unit) extras.push(`单位 ${entry.unit}`);
  const desc = entry.description ? ` · ${entry.description}` : '';
  return `本体 · ${meta?.short || entry.kind} · ${entry.name} [${entry.id}]${extras.length ? ` (${extras.join('，')})` : ''}${desc}`;
}

export function renderOntologyExplorer({
  content,
  pending = null,
  ex = {},
  actionableIssues = null,
  viewMode = 'graph',
  selectedId = null,
  filterKind = 'all',
  filterState = 'all',
  onStateChange,
  onConfirmPending,
  onRejectPending,
  onQuickRecompile,
  onResolveEntry,
  onOpenIssueCenter,
  onTriggerDefine,
  onQuote,
  onExportHtml,
}) {
  const model = buildOntologyErdModel(content, {pending});
  const root = el('div', 'v2-ont-shell');
  const validModes = ['graph', 'framework', 'list'];
  const state = {
    viewMode: validModes.includes(viewMode) ? viewMode : 'graph',
    selectedId: selectedId && model.byId.has(selectedId) ? selectedId : null,
    filterKind: filterKind || 'all',
    filterState: filterState || 'all',
    zoom: 1,
    panX: 0,
    panY: 0,
  };

  const notifyState = () => onStateChange?.({
    viewMode: state.viewMode,
    selectedId: state.selectedId,
    filterKind: state.filterKind,
    filterState: state.filterState,
  });

  // ── 1. Single Slim 42px Top Bar (3 Focused Tabs + Inline Draft Actions) ────
  const topbar = el('header', 'v2-ont-topbar');

  const tabs = el('nav', 'v2-ont-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '本体视图');
  const tabButtons = new Map();
  const openCount = model.questions.filter(q => q.state !== 'known' && q.state !== 'refuted').length;
  const tabDefs = [
    ['graph', '关系图'],
    ['framework', openCount ? `总览 · ${openCount} 待决` : '总览'],
    ['list', `清单 (${model.entries.length})`],
  ];
  for (const [id, label] of tabDefs) {
    const btn = el('button', 'v2-ont-tab', label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.dataset.mode = id;
    btn.onclick = () => {
      if (state.viewMode === id) return;
      state.viewMode = id;
      syncViewMode();
      notifyState();
    };
    tabButtons.set(id, btn);
    tabs.append(btn);
  }
  topbar.append(tabs);

  // Compact single-line pending draft review strip (never steals 140px of height)
  if (pending) {
    const draftBar = el('div', 'v2-ontology-pending v2-ont-draft-inline');
    draftBar.setAttribute('aria-label', '待核对本体草案');
    draftBar.title = pending.reason || '待核对本体草案';
    const badge = el('span', 'v2-ontology-pending-badge', `● 待核对本体草案 · ${model.entries.length} 项`);
    const acceptBtn = el('button', 'v2-ontology-btn v2-ontology-confirm', '确认采用 (a)');
    const rejectBtn = el('button', 'v2-ontology-btn v2-ontology-reject', '驳回 (x)');
    acceptBtn.type = 'button';
    rejectBtn.type = 'button';
    acceptBtn.onclick = () => onConfirmPending?.();
    rejectBtn.onclick = () => onRejectPending?.();
    draftBar.append(badge, acceptBtn, rejectBtn);
    topbar.append(draftBar);
  }

  const rightMeta = el('div', 'v2-ont-topbar-right');
  const auditInfo = AUDIT_META[ex.auditStatus] || AUDIT_META.NONE;
  const syncConflict = actionableIssues?.conflicts?.find(c => c.kind === 'scheme-sync');
  if (syncConflict?.canQuickRebind && onQuickRecompile) {
    const quickBtn = el('button', 'v2-ont-quick-btn', '⚡ 一键重编方案');
    quickBtn.type = 'button';
    quickBtn.onclick = () => void onQuickRecompile();
    rightMeta.append(quickBtn);
  }
  if (actionableIssues?.total && onOpenIssueCenter) {
    const fixNowBtn = el('button', 'v2-ont-ghost-btn is-warn', `待处理 (${actionableIssues.total})`);
    fixNowBtn.type = 'button';
    fixNowBtn.onclick = () => onOpenIssueCenter();
    rightMeta.append(fixNowBtn);
  }
  rightMeta.append(
    el('span', 'v2-ont-meta-pill', pending ? `rev.${ex.revision} → ${ex.revision + 1}` : `rev.${ex.revision || 0}`),
    el('span', `v2-ont-meta-pill is-${auditInfo.tone}`, auditInfo.label),
  );
  if (onExportHtml) {
    const exportBtn = el('button', 'v2-ont-ghost-btn', '导出 HTML');
    exportBtn.type = 'button';
    exportBtn.onclick = () => onExportHtml();
    rightMeta.append(exportBtn);
  }
  topbar.append(rightMeta);
  root.append(topbar);

  // ── 2. Full-Height Stage + On-Demand Slide-Over Inspector Drawer ───────────
  const bodyStage = el('div', 'v2-ont-stage-wrap');
  const mainPane = el('div', 'v2-ont-main-pane');
  const inspectorPane = el('aside', 'v2-ont-drawer');
  inspectorPane.setAttribute('aria-label', '特定本体详情');
  inspectorPane.hidden = true;
  bodyStage.append(mainPane, inspectorPane);
  root.append(bodyStage);

  // ── 2A. Tab 1: Full-Bleed Entity-Card Relationship Graph ───────────────────
  const graphPane = el('section', 'v2-ont-graph-pane');
  graphPane.setAttribute('aria-label', '本体实体关系图');

  const viewport = el('div', 'v2-ont-graph-viewport');
  viewport.tabIndex = 0;
  const erdStage = el('div', 'v2-ont-erd-stage');
  viewport.append(erdStage);

  // Subtle floating bottom-left hint & bottom-right zoom pill (Figma / Liam ERD style)
  const floatHint = el('div', 'v2-ont-float-hint', '点击实体卡片、量测行或连线查看详情 · 拖拽平移');
  const zoomDock = el('div', 'v2-ont-float-zoom');
  const zoomOutBtn = el('button', 'v2-ont-zoom-btn', '−');
  const zoomLabel = el('button', 'v2-ont-zoom-btn v2-ont-zoom-val', '100%');
  const zoomInBtn = el('button', 'v2-ont-zoom-btn', '+');
  const fitBtn = el('button', 'v2-ont-zoom-btn', '适配');
  for (const b of [zoomOutBtn, zoomLabel, zoomInBtn, fitBtn]) b.type = 'button';
  zoomDock.append(zoomOutBtn, zoomLabel, zoomInBtn, fitBtn);

  graphPane.append(viewport, floatHint, zoomDock);

  let layoutResult = null;
  const cardElById = new Map();
  const fieldElsByEntryId = new Map();
  const edgePathById = new Map();
  const edgeLabelById = new Map();
  let refOverlayLayer = null;
  const prefix = `v2erd-${Math.random().toString(36).slice(2, 8)}`;

  const registerFieldEl = (entryId, dom) => {
    if (!fieldElsByEntryId.has(entryId)) fieldElsByEntryId.set(entryId, []);
    fieldElsByEntryId.get(entryId).push(dom);
  };

  const applyTransform = () => {
    erdStage.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  };
  const setZoom = next => {
    state.zoom = Math.max(0.5, Math.min(2.0, Number(next.toFixed(2))));
    applyTransform();
  };
  const fitToViewport = () => {
    if (!layoutResult) return;
    const vw = viewport.clientWidth - 40;
    const vh = viewport.clientHeight - 40;
    if (vw > 160 && vh > 160) {
      const scale = Math.min(1, vw / layoutResult.width, vh / layoutResult.height);
      state.zoom = Math.max(0.65, Number(scale.toFixed(2)));
      state.panX = Math.max(0, Math.round((vw - layoutResult.width * state.zoom) / 2));
      state.panY = Math.max(0, Math.round((vh - layoutResult.height * state.zoom) / 2));
    } else {
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
    }
    applyTransform();
  };

  zoomOutBtn.onclick = () => setZoom(state.zoom - 0.12);
  zoomInBtn.onclick = () => setZoom(state.zoom + 0.12);
  zoomLabel.onclick = () => { state.zoom = 1; state.panX = 0; state.panY = 0; applyTransform(); };
  fitBtn.onclick = () => fitToViewport();

  viewport.addEventListener('wheel', ev => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    setZoom(state.zoom + (ev.deltaY < 0 ? 0.1 : -0.1));
  }, {passive: false});

  let drag = null;
  viewport.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || ev.target.closest?.('[data-entry-id],[data-card-id],[data-edge-id]')) return;
    drag = {x: ev.clientX, y: ev.clientY, panX: state.panX, panY: state.panY, moved: false};
    viewport.classList.add('is-panning');
  });
  viewport.addEventListener('pointermove', ev => {
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    const dy = ev.clientY - drag.y;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;
    state.panX = drag.panX + dx;
    state.panY = drag.panY + dy;
    applyTransform();
  });
  const endPan = () => {
    if (!drag) return;
    const wasClick = !drag.moved;
    drag = null;
    viewport.classList.remove('is-panning');
    if (wasClick && state.selectedId) selectEntry(null);
  };
  viewport.addEventListener('pointerup', endPan);
  viewport.addEventListener('pointercancel', endPan);

  const mountErdLayout = layout => {
    layoutResult = layout;
    erdStage.replaceChildren();
    cardElById.clear();
    fieldElsByEntryId.clear();
    edgePathById.clear();
    edgeLabelById.clear();

    if (!layout.cards.length && !layout.containers.length) {
      erdStage.append(el('div', 'v2-ont-erd-empty', '当前本体尚未定义物理对象，可切换到「框架总览」或「清单」查看。'));
      return;
    }

    erdStage.style.width = `${layout.width}px`;
    erdStage.style.height = `${layout.height}px`;

    // 1. Compound Containers
    for (const box of layout.containers) {
      const frame = el('section', `v2-erd-group state-${box.entry.state}`);
      frame.dataset.cardId = box.id;
      frame.dataset.entryId = box.id;
      frame.style.left = `${box.x}px`;
      frame.style.top = `${box.y}px`;
      frame.style.width = `${box.width}px`;
      frame.style.height = `${box.height}px`;

      const head = el('header', 'v2-erd-group-head');
      const titleBtn = el('button', 'v2-erd-group-title', box.entry.name);
      titleBtn.type = 'button';
      titleBtn.title = `${box.entry.name} [${box.id}]`;
      titleBtn.onclick = ev => { ev.stopPropagation(); selectEntry(box.id); };
      head.append(el('i', `v2-ont-dot state-${box.entry.state}`), titleBtn);

      const headerItems = [
        ...box.fields.structuralRelations.map(r => ({entry: r, kind: 'relations', badge: `↗ ${shortText(model.byId.get(r.subjectId)?.name || '', 7)} · ${shortText(r.predicate, 9)}`})),
        ...box.fields.quantities.map(q => ({entry: q, kind: 'quantities', badge: `◈ ${compactName(q.name, 14)}`})),
        ...box.fields.defects.map(d => ({entry: d, kind: 'defects', badge: `✕ ${compactName(d.name, 14)}`})),
      ];
      if (headerItems.length) {
        const strip = el('div', 'v2-erd-group-badges');
        for (const item of headerItems) {
          const b = el('button', `v2-erd-group-chip tone-${ONTOLOGY_KIND_META[item.kind].tone} state-${item.entry.state}`);
          b.type = 'button';
          b.dataset.entryId = item.entry.id;
          b.title = `${item.entry.name}：${item.entry.description || ''}`;
          b.textContent = item.badge;
          b.onclick = ev => { ev.stopPropagation(); selectEntry(item.entry.id); };
          registerFieldEl(item.entry.id, b);
          strip.append(b);
        }
        head.append(strip);
      }
      frame.append(head);
      cardElById.set(box.id, frame);
      erdStage.append(frame);
    }

    // 2. Orthogonal SVG Edge Layer
    const svg = svgEl('svg', {
      class: 'v2-erd-svg',
      width: layout.width,
      height: layout.height,
      viewBox: `0 0 ${layout.width} ${layout.height}`,
    });
    const defs = svgEl('defs');
    const mkArrow = (id, cls) => {
      const m = svgEl('marker', {id, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 6.5, markerHeight: 6.5, orient: 'auto'});
      m.append(svgEl('path', {class: `v2-erd-arrow ${cls}`, d: 'M0 1 7 4 0 7z'}));
      return m;
    };
    defs.append(
      mkArrow(`${prefix}-arr`, ''),
      mkArrow(`${prefix}-arr-on`, 'is-active'),
      mkArrow(`${prefix}-arr-ref`, 'is-ref'),
    );
    svg.append(defs);

    const edgeGroup = svgEl('g', {class: 'v2-erd-edges'});
    for (const edge of layout.edges) {
      if (!edge.path) continue;
      const dashed = isPendingState(edge.entry.state);
      const hit = svgEl('path', {class: 'v2-erd-edge-hit', d: edge.path, 'data-edge-id': edge.id});
      const path = svgEl('path', {
        class: `v2-erd-edge${dashed ? ' is-dashed' : ''}`,
        d: edge.path,
        'data-edge-id': edge.id,
        'data-from': edge.from,
        'data-to': edge.to,
        'marker-end': `url(#${prefix}-arr)`,
      });
      hit.addEventListener('click', ev => { ev.stopPropagation(); selectEntry(edge.id); });
      edgeGroup.append(path, hit);
      edgePathById.set(edge.id, path);
    }
    refOverlayLayer = svgEl('g', {class: 'v2-erd-ref-overlay', 'aria-hidden': 'true'});
    svg.append(edgeGroup, refOverlayLayer);
    erdStage.append(svg);

    // 3. Clean Minimal Entity Cards
    for (const card of layout.cards) {
      const entry = card.entry;
      const fields = card.fields;
      const art = el('article', `v2-erd-card state-${entry.state}`);
      art.dataset.cardId = card.id;
      art.dataset.entryId = card.id;
      art.style.left = `${card.x}px`;
      art.style.top = `${card.y}px`;
      art.style.width = `${card.width}px`;
      art.style.height = `${card.height}px`;

      const header = el('button', 'v2-erd-card-head');
      header.type = 'button';
      header.title = `${entry.name} [${entry.id}]`;
      header.onclick = ev => { ev.stopPropagation(); selectEntry(card.id); };
      header.append(
        el('span', 'v2-erd-card-title', compactName(entry.name, 20)),
        el('i', `v2-ont-dot state-${entry.state}`),
      );
      art.append(header);

      const body = el('div', 'v2-erd-card-body');
      for (const q of fields.quantities) {
        const row = el('button', `v2-erd-row tone-quantity state-${q.state}`);
        row.type = 'button';
        row.dataset.entryId = q.id;
        row.title = `${q.name} (${q.unit}) — ${q.description || ''}`;
        row.append(
          el('span', 'v2-erd-row-icon', '◈'),
          el('span', 'v2-erd-row-name', compactName(q.name, 18)),
          el('code', 'v2-erd-row-unit', q.unit || '—'),
        );
        row.onclick = ev => { ev.stopPropagation(); selectEntry(q.id); };
        registerFieldEl(q.id, row);
        body.append(row);
      }
      for (const d of fields.defects) {
        const sm = ONTOLOGY_STATE_META[d.state] || ONTOLOGY_STATE_META.unresolved;
        const row = el('button', `v2-erd-row tone-defect state-${d.state}`);
        row.type = 'button';
        row.dataset.entryId = d.id;
        row.title = `${d.name} [${sm.label}] — ${d.description || ''}`;
        row.append(
          el('span', 'v2-erd-row-icon', '✕'),
          el('span', 'v2-erd-row-name', compactName(d.name, 18)),
          el('span', `v2-erd-row-state state-${d.state}`, sm.short),
        );
        row.onclick = ev => { ev.stopPropagation(); selectEntry(d.id); };
        registerFieldEl(d.id, row);
        body.append(row);
      }
      if (!fields.quantities.length && !fields.defects.length) {
        const refCount = fields.referencedByQuantities.length;
        const relCount = fields.incomingRelations.length;
        const roleText = refCount
          ? `视觉基准 · 支撑 ${refCount} 项量测`
          : relCount
            ? `关联实体 · ${relCount} 条关系`
            : '物理对象';
        body.append(el('div', 'v2-erd-role-summary', roleText));
      }
      art.append(body);

      cardElById.set(card.id, art);
      erdStage.append(art);
    }

    // 4. Clean Collision-Free Edge Predicate Labels
    for (const edge of layout.edges) {
      if (!edge.labelBox) continue;
      const pill = el('button', `v2-erd-edge-label state-${edge.entry.state}`);
      pill.type = 'button';
      pill.dataset.edgeId = edge.id;
      pill.dataset.entryId = edge.id;
      pill.title = `${edge.entry.name}：${edge.entry.predicate}`;
      pill.textContent = edge.label;
      pill.style.left = `${edge.labelBox.x}px`;
      pill.style.top = `${edge.labelBox.y}px`;
      pill.style.width = `${edge.labelBox.width}px`;
      pill.style.height = `${edge.labelBox.height}px`;
      pill.onclick = ev => { ev.stopPropagation(); selectEntry(edge.id); };
      edgeLabelById.set(edge.id, pill);
      erdStage.append(pill);
    }

    syncSelectionAndFilters();
    fitToViewport();
  };

  // ── 2B. Tab 2: Calm Flat Engineering Spec Overview (Zero Rainbow Cards / AI Slop) ─
  const frameworkPane = el('section', 'v2-ont-framework-pane');
  frameworkPane.setAttribute('aria-label', '本体总览');
  const docWrap = el('div', 'v2-ont-doc');

  if (pending) {
    const note = el('div', 'v2-ont-doc-banner');
    note.append(
      el('div', 'v2-ont-doc-kicker', `待核对草案 · rev.${pending.baseRevision} → rev.${pending.baseRevision + 1}`),
      el('p', 'v2-ont-doc-prose', pending.reason || 'Agent 提交的本体草案'),
    );
    docWrap.append(note);
  }

  // Compact Header Spec Sheet: Goal + Inline Category Jump Counts
  const summarySheet = el('section', 'v2-ont-sheet');
  const goalRow = el('div', 'v2-ont-goal-row');
  goalRow.append(
    el('span', 'v2-ont-sheet-label', '检测目标'),
    el('p', 'v2-ont-goal-text v2-ont-doc-lead', typeof content?.goal === 'string' && content.goal ? content.goal : '（未填写检测目标）'),
  );
  const countStrip = el('div', 'v2-ont-count-strip');
  for (const [kind, label, count] of [
    ['objects', '对象', model.objects.length],
    ['relations', '关系', model.relations.length],
    ['quantities', '量测', model.quantities.length],
    ['defects', '缺陷', model.defects.length],
    ['conditions', '条件', model.conditions.length],
    ['nuisanceFactors', '干扰', model.nuisanceFactors.length],
  ]) {
    const btn = el('button', 'v2-ont-count-link');
    btn.type = 'button';
    btn.append(el('span', '', label), el('strong', '', String(count)));
    btn.onclick = () => {
      state.viewMode = 'list';
      state.filterKind = kind;
      state.filterState = 'all';
      syncViewMode();
      syncFilters();
      notifyState();
    };
    countStrip.append(btn);
  }
  summarySheet.append(goalRow, countStrip);
  docWrap.append(summarySheet);

  // Actionable Queue Table (Conflicts + Open Questions with direct 1-click actions)
  const openQuestions = model.questions.filter(q => q.state !== 'known' && q.state !== 'refuted');
  const conflicts = actionableIssues?.conflicts || [];
  if (conflicts.length || openQuestions.length) {
    const actSheet = el('section', 'v2-ont-sheet');
    const secHead = el('div', 'v2-ont-sheet-head');
    secHead.append(
      el('h2', 'v2-ont-sheet-title', `待处理项 (${conflicts.length + openQuestions.length})`),
      el('span', 'v2-ont-sheet-hint', '可直接确认或一键重编'),
    );
    actSheet.append(secHead);
    const tbl = el('div', 'v2-ont-flat-table');
    for (const c of conflicts) {
      const row = el('div', 'v2-ont-flat-row is-conflict');
      row.append(
        el('span', 'v2-ont-row-tag is-conflict', '冲突'),
        el('div', 'v2-ont-row-main', ''),
      );
      row.lastChild.append(
        el('strong', 'v2-ont-row-title', c.title),
        el('span', 'v2-ont-row-desc', c.summary),
      );
      const actCell = el('div', 'v2-ont-row-acts');
      if (c.kind === 'scheme-sync' && c.canQuickRebind && onQuickRecompile) {
        const b = el('button', 'v2-ont-row-btn is-primary', '⚡ 一键重编');
        b.type = 'button';
        b.onclick = () => void onQuickRecompile();
        actCell.append(b);
      } else if (onQuote) {
        const b = el('button', 'v2-ont-row-btn', '交 Agent');
        b.type = 'button';
        b.onclick = () => onQuote(`请核对并修复冲突项「${c.title}」：${c.summary}`);
        actCell.append(b);
      }
      row.append(actCell);
      tbl.append(row);
    }
    for (const q of openQuestions) {
      const row = el('div', 'v2-ont-flat-row');
      row.dataset.entryId = q.id;
      row.append(
        el('span', `v2-ont-row-tag is-${q.state === 'assumed' ? 'assumed' : 'open'}`, q.state === 'assumed' ? '待拍板' : '待决'),
      );
      const main = el('button', 'v2-ont-row-main is-clickable');
      main.type = 'button';
      main.append(
        el('strong', 'v2-ont-row-title', q.name),
        el('span', 'v2-ont-row-desc', q.description || '—'),
      );
      main.onclick = () => selectEntry(q.id);
      const actCell = el('div', 'v2-ont-row-acts');
      if (onResolveEntry && !pending) {
        const okBtn = el('button', 'v2-ont-row-btn is-primary', '按现状确认');
        okBtn.type = 'button';
        okBtn.onclick = () => void onResolveEntry(q.id, {decision: 'known'});
        actCell.append(okBtn);
      }
      const detailBtn = el('button', 'v2-ont-row-btn', '详情');
      detailBtn.type = 'button';
      detailBtn.onclick = () => selectEntry(q.id);
      actCell.append(detailBtn);
      row.append(main, actCell);
      tbl.append(row);
    }
    actSheet.append(tbl);
    docWrap.append(actSheet);
  }

  // Flat Engineering Spec Tables for Conditions & Nuisance Factors (1-line scannable, click for full detail)
  const renderSpecTable = (title, items) => {
    if (!items.length) return;
    const sheet = el('section', 'v2-ont-sheet');
    const secHead = el('div', 'v2-ont-sheet-head');
    secHead.append(el('h2', 'v2-ont-sheet-title', `${title} (${items.length})`));
    sheet.append(secHead);
    const tbl = el('div', 'v2-ont-flat-table');
    for (const item of items) {
      const sMeta = ONTOLOGY_STATE_META[item.state] || ONTOLOGY_STATE_META.unresolved;
      const row = el('button', 'v2-ont-flat-row is-clickable');
      row.type = 'button';
      row.dataset.entryId = item.id;
      const tagText = item.kind === 'conditions'
        ? (item.requiredForAcceptance ? '验收必测' : '记录')
        : sMeta.short;
      row.append(
        el('span', `v2-ont-row-tag is-${item.requiredForAcceptance ? 'ok' : item.state || 'muted'}`, tagText),
        el('span', 'v2-ont-row-name', item.name),
        el('span', 'v2-ont-row-desc', item.description || '—'),
      );
      row.onclick = () => selectEntry(item.id);
      tbl.append(row);
    }
    sheet.append(tbl);
    docWrap.append(sheet);
  };

  renderSpecTable('适用条件', model.conditions);
  renderSpecTable('干扰因子（非缺陷波动）', model.nuisanceFactors);

  if (model.sources.length) {
    const details = el('details', 'v2-ont-sources-fold');
    details.append(el('summary', 'v2-ont-sources-summary', `依据来源 (${model.sources.length})`));
    const tbl = el('div', 'v2-ont-flat-table');
    for (const src of model.sources) {
      const row = el('div', 'v2-ont-flat-row is-source');
      row.append(
        el('span', 'v2-ont-row-tag is-muted', SOURCE_KIND_LABELS[src.kind] || src.kind),
        el('span', 'v2-ont-row-name', src.ref || src.id),
        el('span', 'v2-ont-row-desc', src.text || '—'),
      );
      tbl.append(row);
    }
    details.append(tbl);
    docWrap.append(details);
  }
  frameworkPane.append(docWrap);

  // ── 2C. Tab 3: Calm Flat Engineering Table (Zero Rainbow Chips / Neon Bars) ──
  const listPane = el('section', 'v2-ont-list-pane');
  listPane.setAttribute('aria-label', '本体清单');

  const filterBar = el('div', 'v2-ont-list-filters');
  const kindStrip = el('div', 'v2-ont-seg-strip');
  const kindButtons = new Map();
  for (const [k, label, count] of [
    ['all', '全部', model.entries.length],
    ...Object.entries(ONTOLOGY_KIND_META).map(([k, m]) => [k, m.short, model.kindCounts[k] || 0]),
  ]) {
    const btn = el('button', 'v2-ont-seg-btn v2-ont-chip');
    btn.type = 'button';
    btn.dataset.kind = k;
    btn.append(el('span', '', label), el('span', 'v2-ont-seg-count v2-ont-chip-count', String(count)));
    btn.onclick = () => {
      state.filterKind = state.filterKind === k && k !== 'all' ? 'all' : k;
      syncFilters();
      notifyState();
    };
    kindButtons.set(k, btn);
    kindStrip.append(btn);
  }
  const stateStrip = el('div', 'v2-ont-seg-strip');
  const stateButtons = new Map();
  for (const [sKey, sMeta] of Object.entries(ONTOLOGY_STATE_META)) {
    const count = model.stateCounts[sKey] || 0;
    if (!count && sKey === 'refuted') continue;
    const btn = el('button', 'v2-ont-seg-btn');
    btn.type = 'button';
    btn.dataset.state = sKey;
    btn.append(el('span', '', sMeta.short), el('span', 'v2-ont-seg-count', String(count)));
    btn.onclick = () => {
      state.filterState = state.filterState === sKey ? 'all' : sKey;
      syncFilters();
      notifyState();
    };
    stateButtons.set(sKey, btn);
    stateStrip.append(btn);
  }
  filterBar.append(kindStrip, stateStrip);
  listPane.append(filterBar);

  const tableHead = el('div', 'v2-ont-tbl-head');
  tableHead.append(
    el('span', '', '类型'),
    el('span', '', '名称'),
    el('span', '', '状态 / 规格'),
    el('span', '', '说明'),
  );
  listPane.append(tableHead);

  const listScroll = el('div', 'v2-ont-list-scroll');
  const listRowElements = new Map();
  const listSectionElements = [];
  const orderedKinds = ['objects', 'relations', 'quantities', 'defects', 'conditions', 'nuisanceFactors', 'questions'];

  for (const kind of orderedKinds) {
    const items = kind === 'objects'
      ? orderObjectsHierarchy(model.objects).map(x => x.entry)
      : model.entries.filter(e => e.kind === kind);
    if (!items.length) continue;
    const sec = el('div', 'v2-ont-list-section');
    sec.dataset.kind = kind;
    for (const entry of items) {
      const meta = ONTOLOGY_KIND_META[entry.kind];
      const sMeta = ONTOLOGY_STATE_META[entry.state] || ONTOLOGY_STATE_META.unresolved;
      const depth = model.depths.get(entry.id) || 0;
      const row = el('button', `v2-ont-list-row state-${entry.state || 'unresolved'}`);
      row.type = 'button';
      row.dataset.nodeId = entry.id;
      row.dataset.kind = entry.kind;
      row.dataset.state = entry.state || 'unresolved';
      const titleCell = el('span', 'v2-ont-list-name', `${depth ? `${'└ '.padStart(depth * 2 + 2, '  ')}` : ''}${entry.name}`);
      const specText = entry.unit
        || (entry.kind === 'relations' ? shortText(entry.predicate, 10) : '')
        || (entry.kind === 'conditions' ? (entry.requiredForAcceptance ? '验收必测' : '记录') : '');
      const statusCell = el('span', 'v2-ont-list-meta', specText ? `${sMeta.short} · ${specText}` : sMeta.short);
      row.append(
        el('span', 'v2-ont-list-kind', meta.short),
        titleCell,
        statusCell,
        el('span', 'v2-ont-list-desc', entry.description || '—'),
      );
      row.onclick = () => selectEntry(entry.id);
      sec.append(row);
      listRowElements.set(entry.id, row);
    }
    listSectionElements.push(sec);
    listScroll.append(sec);
  }
  listPane.append(listScroll);

  mainPane.append(graphPane, frameworkPane, listPane);

  // ── 3. On-Demand Slide-Over Inspector Drawer (Only visible when selected) ──
  function renderInspector() {
    inspectorPane.replaceChildren();
    const entry = state.selectedId ? model.byId.get(state.selectedId) : null;
    inspectorPane.hidden = !entry;
    bodyStage.classList.toggle('has-drawer', Boolean(entry));
    if (!entry) return;

    const kindMeta = ONTOLOGY_KIND_META[entry.kind] || {label: entry.kind, tone: 'neutral'};
    const stateMeta = ONTOLOGY_STATE_META[entry.state] || ONTOLOGY_STATE_META.unresolved;

    const head = el('div', 'v2-ont-insp-head');
    const badges = el('div', 'v2-ont-insp-badges');
    badges.append(
      el('span', `v2-ont-badge tone-${kindMeta.tone}`, kindMeta.label),
      el('span', `v2-ont-badge state-${entry.state || 'unresolved'}`, stateMeta.label),
    );
    if (model.diffAdded.has(entry.id)) badges.append(el('span', 'v2-ont-badge is-diff-new', '草案新增'));
    else if (model.diffChanged.has(entry.id)) badges.append(el('span', 'v2-ont-badge is-diff-changed', '草案修订'));

    const closeBtn = el('button', 'v2-ont-insp-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = '关闭详情 (Esc)';
    closeBtn.onclick = () => selectEntry(null);
    const titleRow = el('div', 'v2-ont-insp-title-row');
    titleRow.append(el('h3', 'v2-ont-insp-title', entry.name), closeBtn);
    const idLine = el('div', 'v2-ont-insp-idline');
    idLine.append(el('code', 'v2-ont-id-code', entry.id));
    if (entry.ontologyType) idLine.append(el('span', 'v2-ont-meta-tag', entry.ontologyType));
    if (entry.definitionScope) idLine.append(el('span', 'v2-ont-meta-tag', SCOPE_LABELS[entry.definitionScope] || entry.definitionScope));
    head.append(badges, titleRow, idLine);
    inspectorPane.append(head);

    const descBlock = el('section', 'v2-ont-insp-block');
    descBlock.append(el('h4', 'v2-ont-insp-label', '含义说明'), el('p', 'v2-ont-insp-desc', entry.description || '—'));
    inspectorPane.append(descBlock);

    const fields = [];
    const makeRefChip = id => {
      const target = model.byId.get(id);
      if (!target) return el('code', 'v2-ont-id-code', id);
      const b = el('button', `v2-ont-jump-chip tone-${ONTOLOGY_KIND_META[target.kind]?.tone || 'object'}`);
      b.type = 'button';
      b.append(el('i', `v2-ont-dot state-${target.state}`), document.createTextNode(target.name));
      b.onclick = () => selectEntry(target.id);
      return b;
    };
    const chipGroup = ids => {
      const wrap = el('div', 'v2-ont-jump-list');
      for (const id of arr(ids)) wrap.append(makeRefChip(id));
      return wrap;
    };

    if (entry.observability?.status) {
      fields.push(['可观测性', el('span', '', OBS_LABELS[entry.observability.status] || entry.observability.status)]);
      if (entry.observability.visualProxy) fields.push(['视觉代理量', el('span', '', entry.observability.visualProxy)]);
    }
    if (entry.kind === 'objects' && entry.parentId) fields.push(['所属父对象', makeRefChip(entry.parentId)]);
    if (entry.kind === 'relations') {
      fields.push(['主体对象', makeRefChip(entry.subjectId)]);
      fields.push(['关系谓词', el('span', 'v2-ont-predicate-pill', entry.predicate || '—')]);
      fields.push(['客体对象', makeRefChip(entry.objectId)]);
      if (entry.qualifiers && Object.keys(entry.qualifiers).length) {
        fields.push(['限定条件', el('code', 'v2-ont-id-code', JSON.stringify(entry.qualifiers))]);
      }
    }
    if (entry.kind === 'quantities') {
      fields.push(['量测单位', el('code', 'v2-ont-unit-pill', entry.unit || '—')]);
      if (arr(entry.subjectIds).length) fields.push(['量测对象', chipGroup(entry.subjectIds)]);
      if (arr(entry.referenceIds).length) fields.push(['参考基准', chipGroup(entry.referenceIds)]);
      if (entry.relationId) fields.push(['关联关系', makeRefChip(entry.relationId)]);
    }
    if (entry.kind === 'defects') {
      if (arr(entry.subjectIds).length) fields.push(['涉及对象', chipGroup(entry.subjectIds)]);
      if (arr(entry.quantityIds).length) fields.push(['判定量测', chipGroup(entry.quantityIds)]);
      if (arr(entry.relationIds).length) fields.push(['关联关系', chipGroup(entry.relationIds)]);
    }
    if (entry.kind === 'conditions') {
      fields.push(['验收要求', el('span', entry.requiredForAcceptance ? 'v2-ont-req-yes' : 'v2-ont-req-no', entry.requiredForAcceptance ? '验收必测样本条件' : '仅记录（未纳入验收覆盖）')]);
    }
    if (['conditions', 'nuisanceFactors', 'questions'].includes(entry.kind) && arr(entry.aboutIds).length) {
      fields.push(['关联本体', chipGroup(entry.aboutIds)]);
    }

    if (fields.length) {
      const propBlock = el('section', 'v2-ont-insp-block');
      propBlock.append(el('h4', 'v2-ont-insp-label', '结构属性'));
      const dl = el('dl', 'v2-ont-prop-grid');
      for (const [k, node] of fields) {
        dl.append(el('dt', '', k));
        const dd = el('dd', '');
        dd.append(node);
        dl.append(dd);
      }
      propBlock.append(dl);
      inspectorPane.append(propBlock);
    }

    const up = [...(model.upstream.get(entry.id) || [])];
    const down = [...(model.downstream.get(entry.id) || [])];
    if (up.length || down.length) {
      const chainBlock = el('section', 'v2-ont-insp-block');
      chainBlock.append(el('h4', 'v2-ont-insp-label', '因果关系链路'));
      if (up.length) {
        const sub = el('div', 'v2-ont-chain-row');
        sub.append(el('span', 'v2-ont-chain-dir', '上游依据 ←'), chipGroup(up));
        chainBlock.append(sub);
      }
      if (down.length) {
        const sub = el('div', 'v2-ont-chain-row');
        sub.append(el('span', 'v2-ont-chain-dir', '下游影响 →'), chipGroup(down));
        chainBlock.append(sub);
      }
      inspectorPane.append(chainBlock);
    }

    const citedSources = arr(entry.sourceIds).map(id => model.sourcesById.get(id)).filter(Boolean);
    if (citedSources.length) {
      const srcBlock = el('section', 'v2-ont-insp-block');
      srcBlock.append(el('h4', 'v2-ont-insp-label', `依据来源 (${citedSources.length})`));
      for (const src of citedSources) {
        const card = el('div', 'v2-ont-source-card');
        const row = el('div', 'v2-ont-source-card-head');
        row.append(
          el('span', 'v2-ont-source-kind', SOURCE_KIND_LABELS[src.kind] || src.kind),
          el('span', 'v2-ont-source-ref', src.ref || src.id),
        );
        card.append(row, el('p', 'v2-ont-source-text', src.text || '—'));
        srcBlock.append(card);
      }
      inspectorPane.append(srcBlock);
    }

    const actions = el('div', 'v2-ont-insp-actions');
    const canResolveHere = Boolean(onResolveEntry && !pending && isPendingState(entry.state));
    if (canResolveHere) {
      const resolveForm = el('form', 'v2-ont-insp-resolve');
      const noteInput = el('input', 'v2-ont-insp-input');
      noteInput.type = 'text';
      noteInput.placeholder = '可选：填写确认结论后结项…';
      const resolveRow = el('div', 'v2-ont-insp-resolve-row');
      const confirmBtn = el('button', 'v2-ontology-btn v2-ontology-confirm', '确认结项');
      confirmBtn.type = 'submit';
      const refuteBtn = el('button', 'v2-ontology-btn', '排除/否定');
      refuteBtn.type = 'button';
      refuteBtn.onclick = () => void onResolveEntry(entry.id, {decision: 'refuted', note: noteInput.value.trim()});
      resolveRow.append(confirmBtn, refuteBtn);
      resolveForm.onsubmit = ev => {
        ev.preventDefault();
        void onResolveEntry(entry.id, {decision: 'known', note: noteInput.value.trim()});
      };
      resolveForm.append(noteInput, resolveRow);
      inspectorPane.append(resolveForm);
    }
    const quoteBtn = el('button', 'v2-ontology-btn v2-ontology-confirm', '引用到终端讨论 (q)');
    quoteBtn.type = 'button';
    quoteBtn.onclick = () => onQuote?.(quoteForEntry(entry, model.byId));
    const defineBtn = el('button', 'v2-ontology-btn', '修订本体 (d)');
    defineBtn.type = 'button';
    defineBtn.onclick = () => onTriggerDefine?.();
    actions.append(quoteBtn, defineBtn);
    inspectorPane.append(actions);
  }

  // ── 4. Selection & Filter Sync ─────────────────────────────────────────────
  function matchesFilter(entry) {
    if (state.filterKind !== 'all' && entry.kind !== state.filterKind) return false;
    if (state.filterState !== 'all' && entry.state !== state.filterState) return false;
    return true;
  }

  function syncSelectionAndFilters() {
    const closure = model.causalClosure(state.selectedId);

    for (const [cardId, cardEl] of cardElById) {
      const isSelected = state.selectedId === cardId;
      const isConnected = closure ? (!isSelected && closure.activeCards.has(cardId)) : false;
      const isGroup = model.groupIds.has(cardId);
      const dimmed = closure ? (!isGroup && !closure.activeCards.has(cardId)) : false;
      cardEl.classList.toggle('is-selected', isSelected);
      cardEl.classList.toggle('is-connected', isConnected);
      cardEl.classList.toggle('is-dimmed', dimmed);
    }

    for (const [entryId, doms] of fieldElsByEntryId) {
      const isSelected = state.selectedId === entryId;
      const isConnected = closure ? (!isSelected && closure.connected.has(entryId)) : false;
      const dimmed = closure ? !closure.connected.has(entryId) : false;
      for (const dom of doms) {
        dom.classList.toggle('is-selected', isSelected);
        dom.classList.toggle('is-connected', isConnected);
        dom.classList.toggle('is-dimmed', dimmed);
      }
    }

    for (const [edgeId, path] of edgePathById) {
      const active = closure ? (state.selectedId === edgeId || closure.connected.has(edgeId)) : false;
      const dimmed = closure ? !active : false;
      path.classList.toggle('is-active', active);
      path.classList.toggle('is-dimmed', dimmed);
      path.setAttribute('marker-end', `url(#${prefix}-${active ? 'arr-on' : 'arr'})`);
      const pill = edgeLabelById.get(edgeId);
      if (pill) {
        pill.classList.toggle('is-selected', state.selectedId === edgeId);
        pill.classList.toggle('is-active', active);
        pill.classList.toggle('is-dimmed', dimmed);
      }
    }

    if (refOverlayLayer && layoutResult) {
      refOverlayLayer.replaceChildren();
      if (closure?.referenceArcs?.length) {
        const boxById = new Map(layoutResult.cards.map(c => [c.id, c]));
        for (const arc of closure.referenceArcs) {
          const a = boxById.get(arc.from), b = boxById.get(arc.to);
          if (!a || !b) continue;
          const x1 = a.x + a.width / 2, y1 = a.y + a.height;
          const x2 = b.x + b.width / 2, y2 = b.y;
          const midY = (y1 + y2) / 2;
          refOverlayLayer.append(svgEl('path', {
            class: 'v2-erd-ref-arc',
            d: `M${x1} ${y1} C${x1} ${midY} ${x2} ${midY} ${x2} ${y2}`,
            'marker-end': `url(#${prefix}-arr-ref)`,
          }));
        }
      }
    }

    for (const [id, row] of listRowElements) {
      const entry = model.byId.get(id);
      row.hidden = !matchesFilter(entry);
      row.classList.toggle('is-selected', id === state.selectedId);
      row.setAttribute('aria-current', id === state.selectedId ? 'true' : 'false');
    }
    for (const sec of listSectionElements) {
      sec.hidden = state.filterKind !== 'all' && sec.dataset.kind !== state.filterKind;
    }

    renderInspector();
  }

  function syncFilters() {
    for (const [k, btn] of kindButtons) btn.setAttribute('aria-pressed', String(state.filterKind === k));
    for (const [s, btn] of stateButtons) btn.setAttribute('aria-pressed', String(state.filterState === s));
    syncSelectionAndFilters();
  }

  function syncViewMode() {
    for (const [mode, btn] of tabButtons) btn.setAttribute('aria-selected', String(state.viewMode === mode));
    root.classList.toggle('is-light-doc', state.viewMode !== 'graph');
    graphPane.hidden = state.viewMode !== 'graph';
    frameworkPane.hidden = state.viewMode !== 'framework';
    listPane.hidden = state.viewMode !== 'list';
    if (state.viewMode === 'graph' && layoutResult) fitToViewport();
  }

  function selectEntry(id) {
    state.selectedId = id && model.byId.has(id) ? id : null;
    syncSelectionAndFilters();
    notifyState();
  }

  function moveSelection(delta) {
    const ids = model.entries.filter(matchesFilter).map(e => e.id);
    if (!ids.length) return;
    const cur = state.selectedId ? ids.indexOf(state.selectedId) : -1;
    const nextIdx = cur < 0 ? (delta > 0 ? 0 : ids.length - 1) : (cur + delta + ids.length) % ids.length;
    selectEntry(ids[nextIdx]);
    if (state.viewMode === 'list') listRowElements.get(ids[nextIdx])?.scrollIntoView?.({block: 'nearest'});
  }

  function toggleMode() {
    const order = ['graph', 'framework', 'list'];
    state.viewMode = order[(order.indexOf(state.viewMode) + 1) % order.length];
    syncViewMode();
    notifyState();
  }

  function getSelectedQuote() {
    const entry = state.selectedId ? model.byId.get(state.selectedId) : null;
    return entry ? quoteForEntry(entry, model.byId) : null;
  }

  syncViewMode();
  syncFilters();
  const ready = layoutOntologyErd(content, {pending})
    .then(layout => {
      mountErdLayout(layout);
      return layout;
    })
    .catch(err => {
      erdStage.replaceChildren(el('div', 'v2-ont-erd-empty', `图谱布局失败：${err?.message || err}`));
      return null;
    });

  return {
    element: root,
    model,
    ready,
    selectEntry,
    moveSelection,
    toggleMode,
    getSelectedQuote,
    hasSelection: () => Boolean(state.selectedId),
  };
}

const escHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

export async function buildOntologyExportHtml(content, {projectName = 'AgentCV 项目本体', revision = 0, auditStatus = 'UNBOUND'} = {}) {
  const layout = await layoutOntologyErd(content);
  const {model} = layout;
  const auditLabel = (AUDIT_META[auditStatus] || AUDIT_META.NONE).label;

  const containersHtml = layout.containers.map(box => `
    <section class="grp" style="left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px">
      <div class="ghead"><strong>${escHtml(box.entry.name)}</strong></div>
    </section>`).join('');

  const cardsHtml = layout.cards.map(card => `
    <article class="card state-${escHtml(card.entry.state)}" style="left:${card.x}px;top:${card.y}px;width:${card.width}px;height:${card.height}px">
      <div class="chead"><strong>${escHtml(compactName(card.entry.name, 20))}</strong></div>
      <div class="cbody">
        ${card.fields.quantities.map(q => `<div class="row q"><span>◈ ${escHtml(compactName(q.name, 18))}</span><code>${escHtml(q.unit)}</code></div>`).join('')}
        ${card.fields.defects.map(d => `<div class="row d state-${escHtml(d.state)}"><span>✕ ${escHtml(compactName(d.name, 18))}</span></div>`).join('')}
        ${!card.fields.quantities.length && !card.fields.defects.length ? `<div class="role">视觉基准 / 关联实体</div>` : ''}
      </div>
    </article>`).join('');

  const edgesSvg = layout.edges.map(edge =>
    `<path class="edge" d="${edge.path}" marker-end="url(#arr)"/>`,
  ).join('');

  const labelsHtml = layout.edges.filter(e => e.labelBox).map(edge =>
    `<div class="elbl" style="left:${edge.labelBox.x}px;top:${edge.labelBox.y}px;width:${edge.labelBox.width}px;height:${edge.labelBox.height}px">${escHtml(edge.label)}</div>`,
  ).join('');

  const sectionsHtml = Object.entries(ONTOLOGY_KIND_META).map(([kind, meta]) => {
    const items = model.entries.filter(e => e.kind === kind);
    if (!items.length) return '';
    return `<section class="sec"><h2>${escHtml(meta.label)} <span>${items.length}</span></h2>${items.map(e => `
      <article class="item tone-${meta.tone}">
        <div class="ihead"><strong>${escHtml(e.name)}</strong><code>${escHtml(e.id)}</code><span class="st">${escHtml((ONTOLOGY_STATE_META[e.state] || {}).label || e.state)}</span></div>
        <p>${escHtml(e.description || '—')}</p>
      </article>`).join('')}</section>`;
  }).join('');

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(projectName)} · 实体关系图谱</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#090b0e;color:#e2e8f0;font:13px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",system-ui,sans-serif}
main{max-width:1120px;margin:0 auto;padding:28px 24px 60px}header{border-bottom:1px solid #1e2430;padding-bottom:16px;margin-bottom:20px}
h1{margin:0 0 6px;font-size:20px}h2{font-size:13px;letter-spacing:.06em;color:#38bdf8;border-bottom:1px solid #1e2430;padding-bottom:6px;margin:24px 0 12px}
.meta{color:#94a3b8;font:12px/1.4 ui-monospace,monospace}.goal{margin:10px 0 0;color:#cbd5e1}
.canvas{background:#090b0e;background-image:radial-gradient(rgba(148,163,184,.12) 1px,transparent 1px);background-size:20px 20px;border:1px solid #1e2430;border-radius:8px;overflow:auto;padding:16px}
.stage{position:relative;margin:0 auto}.grp{position:absolute;border:1px dashed #334155;border-radius:10px;background:rgba(15,23,42,.28)}
.ghead{padding:10px 14px;font-size:12.5px}.card{position:absolute;background:#0f131a;border:1px solid #263142;border-top:2px solid #38bdf8;border-radius:7px;overflow:hidden;box-shadow:0 6px 20px rgba(0,0,0,.35)}
.chead{padding:10px 12px;border-bottom:1px solid #1e2430;font-size:12.5px}.cbody{padding:6px 10px;display:flex;flex-direction:column;gap:4px}
.row{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:#cbd5e1}.row.d.state-refuted{text-decoration:line-through;color:#64748b}
.row code{color:#34d399;font:10.5px ui-monospace,monospace}.role{font-size:11.5px;color:#64748b;padding:4px 0}
svg{position:absolute;inset:0;pointer-events:none}.edge{fill:none;stroke:#475569;stroke-width:1.6}
.elbl{position:absolute;display:flex;align-items:center;justify-content:center;padding:0 8px;border-radius:999px;background:#0d1420;border:1px solid #253a54;color:#93c5fd;font:11px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.item{background:#0d0f13;border:1px solid #1e2430;border-left:3px solid #38bdf8;border-radius:4px;padding:10px 12px;margin-bottom:8px}
.ihead{display:flex;gap:8px;align-items:center;margin-bottom:4px}code{color:#94a3b8;font:11px ui-monospace,monospace}.st{margin-left:auto;color:#94a3b8;font:11px ui-monospace,monospace}.item p{margin:0;color:#cbd5e1}
</style></head><body><main>
<header><h1>${escHtml(projectName)}</h1><div class="meta">Revision v${revision} · ${escHtml(auditLabel)} · ${model.objects.length} 实体 · ${model.relations.length} 关系 · ${model.entries.length} 条本体</div><p class="goal">${escHtml(content?.goal || '')}</p></header>
<div class="canvas"><div class="stage" style="width:${layout.width}px;height:${layout.height}px">
${containersHtml}
<svg width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
<defs><marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto"><path fill="#64748b" d="M0 1 7 4 0 7z"/></marker></defs>
${edgesSvg}</svg>
${cardsHtml}${labelsHtml}
</div></div>${sectionsHtml}</main></body></html>`;
}
