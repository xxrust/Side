import {routeFlowchart} from './flowchart-routing.js';

const COL_GAP = 36;
const ROW_GAP = 70;
const svgNS = 'http://www.w3.org/2000/svg';
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
let chartId = 0;

function svg(tag, attributes = {}, text) {
  const element = document.createElementNS(svgNS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

const isPerInstance = node => Boolean(node && (node.executionScope === 'per-instance' || node.forEach));

function summarizeDataTransferLabel(rawLabel) {
  const s = String(rawLabel || '').trim();
  if (!s) return '';
  if (/^当\s+/.test(s)) {
    const status = s.replace(/^当\s+/, '').trim();
    const map = {VALID: '当通过', NOT_FOUND: '当未检出', FAULT: '当故障', COMPLETED: '当完成'};
    return map[status] || shorten(s, 10);
  }
  const parts = s.split(/[、,，]+/).map(p => p.trim()).filter(Boolean);
  const tags = [];
  const push = tag => { if (tag && !tags.includes(tag)) tags.push(tag); };
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (/gray|grey/.test(lower)) push('灰度图');
    else if (/mask|binary/.test(lower)) push('掩膜');
    else if (/(?:^|[_-])(img|image|crop|roi_img)(?:$|[_-\s←])/.test(lower)) push('图像');
    else if (/lid_?geo|lid_?surface|lid_?contour/.test(lower)) push('盖板几何');
    else if (/pkg_?geo|pkg_?contour/.test(lower)) push('底座几何');
    else if (/geo|geometry|contour|outline|polygon|rim|edge|boundary|line/.test(lower)) push('几何轮廓');
    else if (/shared_?data|locat|bbox|pose|frame|instance|workpiece/.test(lower)) push('定位数据');
    else if (/dot|glue|pad|ridge|weld|feature|measure|metric/.test(lower)) push('特征数据');
    else if (/^[\p{Script=Han}、·\s]{1,10}$/u.test(part)) push(part);
  }
  if (!tags.length) return '';
  if (tags.includes('灰度图') && tags.includes('定位数据') && tags.length === 2) return '灰度图·定位';
  return shorten(tags.slice(0, 2).join('·'), 12);
}

function edgeLabel(edge, from, to) {
  if (to.kind === 'system-exit') return '故障';
  if (from.kind === 'source') return '原图';
  if (from.kind === 'reference') return '参考图';
  if (to.kind === 'category') {
    if (/^未焊/.test(to.title)) return '未焊成立';
    if (/^歪斜/.test(to.title)) return '歪斜成立';
    if (/^(正常|合格)/.test(to.title)) return '合格';
    if (/^证据不足/.test(to.title)) return '证据不足';
    return shorten((to.title || to.id).split(/[（(／]/u)[0], 12);
  }
  if (to.kind === 'decision') {
    if (/歪斜/.test(from.title)) return '歪斜证据';
    if (/未焊/.test(from.title)) return '焊缝证据';
    return '量测证据';
  }
  if (!isPerInstance(from) && isPerInstance(to)) return '逐件扇出';
  if (isPerInstance(from) && !isPerInstance(to)) return '逐件汇总';
  if (edge.kind === 'contains') return '子步骤';
  const semantic = summarizeDataTransferLabel(edge.label);
  if (semantic) return semantic;
  return /^[\p{Script=Han}、·\s]{1,12}$/u.test(edge.label || '') ? edge.label : '前提';
}

function shorten(text, max) {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max - 1).join('') + '…';
}

export function layoutFlowchart(nodes, edges) {
  const byId = new Map(nodes.map(node => [node.id, {
    node, rank: 0, pending: 0, incoming: [], outgoing: [],
    w: {'category': 164, 'system-exit': 150, 'decision': 214}[node.kind] || 214,
    h: {'category': 60, 'system-exit': 54, 'decision': 100}[node.kind] || 76,
  }]));
  const links = [];
  const pairs = new Map();
  for (const edge of edges) {
    const from = byId.get(edge.from), to = byId.get(edge.to);
    if (!from || !to) continue;
    const key = JSON.stringify([edge.from, edge.to]);
    if (pairs.has(key)) {
      pairs.get(key).executed ||= edge.executed === true;
      continue;
    }
    const link = {from, to, executed: edge.executed === true, label: edgeLabel(edge, from.node, to.node)};
    pairs.set(key, link);
    links.push(link);
    from.outgoing.push(link);
    to.incoming.push(link);
  }
  const items = [...byId.values()];
  const rankItems = feedback => {
    for (const item of items) {
      item.rank = 0;
      item.pending = item.incoming.filter(link => !feedback.has(link)).length;
    }
    const queue = items.filter(item => !item.pending);
    for (const item of queue) {
      for (const link of item.outgoing) {
        if (feedback.has(link)) continue;
        link.to.rank = Math.max(link.to.rank, item.rank + 1);
        if (--link.to.pending === 0) queue.push(link.to);
      }
    }
    return queue.length;
  };
  const feedback = new Set();
  if (rankItems(feedback) < items.length) {
    // Ignore DFS back edges for ranking only; the router draws them as returns.
    const seen = new Set(), active = new Set();
    for (const root of items) {
      if (seen.has(root)) continue;
      const stack = [{item:root, next:0}];
      seen.add(root); active.add(root);
      while (stack.length) {
        const frame = stack.at(-1), link = frame.item.outgoing[frame.next++];
        if (!link) { active.delete(frame.item); stack.pop(); continue; }
        if (active.has(link.to)) feedback.add(link);
        else if (!seen.has(link.to)) {
          seen.add(link.to); active.add(link.to); stack.push({item:link.to, next:0});
        }
      }
    }
    rankItems(feedback);
  }

  const layers = [];
  const isFault = ({node}) => node.kind === 'system-exit';
  const decisionRank = items.find(({node}) => node.kind === 'decision')?.rank ?? 0;
  for (const item of items) {
    if (item.node.kind === 'system-exit') item.rank = Math.max(item.rank, decisionRank);
    (layers[item.rank] ??= []).push(item);
  }

  // Order parallel operators by their neighbours. Ties retain the scheme order.
  const position = new Map();
  const order = (layer, parents) => {
    const score = item => {
      const peers = (parents ? item.incoming : item.outgoing)
        .filter(link => !feedback.has(link)).map(link => parents ? link.from : link.to)
        .filter(peer => position.has(peer) && !isFault(peer));
      return peers.length ? peers.reduce((sum, peer) => sum + position.get(peer), 0) / peers.length : 0;
    };
    if (layer.every(item => item.node.kind !== 'category')) {
      const scores = new Map(layer.map(item => [item, score(item)]));
      layer.sort((a, b) => scores.get(a) - scores.get(b));
    }
    layer.filter(item => !isFault(item)).forEach((item, index, row) => position.set(item, index - (row.length - 1) / 2));
  };
  for (const layer of layers) if (layer) order(layer, true);
  for (const layer of [...layers].reverse()) if (layer) order(layer, false);

  let step = 0, top = 0;
  for (const layer of layers) {
    if (!layer) continue;
    const main = layer.filter(item => !isFault(item));
    const height = Math.max(...layer.map(item => item.h));
    const total = main.reduce((width, item) => width + item.w + COL_GAP, -COL_GAP);
    let x = -total / 2;
    const operators = main.filter(({node}) => !node.boundary && !['source', 'reference', 'decision', 'category'].includes(node.kind));
    if (operators.length) step++;
    operators.forEach((item, index) => {
      const suffix = operators.length === 1 ? '' : index < 26 ? String.fromCharCode(97 + index) : `.${index + 1}`;
      item.number = String(step).padStart(2, '0') + suffix;
    });
    for (const item of layer) item.y = top + height / 2;
    for (const item of main) {
      item.x = x + item.w / 2;
      x += item.w + COL_GAP;
    }
    const channels = main.filter(item => item.outgoing.some(link => !isFault(link.to) && link.to.rank === item.rank + 1)).length;
    top += height + Math.max(ROW_GAP, 34 + channels * 12);
  }
  const {wires, bounds} = routeFlowchart(layers, links);
  const ordered = layers.flatMap(layer => layer.slice().sort((a, b) => a.x - b.x));
  const loopItems = ordered.filter(item => isPerInstance(item.node));
  let loopGroup = null;
  if (loopItems.length > 0) {
    const padX = 24, padTop = 30, padBottom = 18;
    const minX = Math.min(...loopItems.map(it => it.x - it.w / 2)) - padX;
    const maxX = Math.max(...loopItems.map(it => it.x + it.w / 2)) + padX;
    const minY = Math.min(...loopItems.map(it => it.y - it.h / 2)) - padTop;
    const maxY = Math.max(...loopItems.map(it => it.y + it.h / 2)) + padBottom;
    loopGroup = {x: minX, y: minY, w: maxX - minX, h: maxY - minY, count: loopItems.length};
    const nextMinX = Math.min(bounds.x, minX - 16);
    const nextMinY = Math.min(bounds.y, minY - 16);
    const nextMaxX = Math.max(bounds.x + bounds.w, maxX + 16);
    const nextMaxY = Math.max(bounds.y + bounds.h, maxY + 16);
    bounds.x = nextMinX;
    bounds.y = nextMinY;
    bounds.w = nextMaxX - nextMinX;
    bounds.h = nextMaxY - nextMinY;
  }
  return {items: ordered, wires, bounds, loopGroup};
}

function silhouette({node, w, h}) {
  const x = w / 2, y = h / 2;
  if (node.kind === 'decision') return svg('path', {d: `M0,${-y} L${x},0 0,${y} ${-x},0 Z`});
  if (node.kind === 'system-exit') return svg('path', {d: `M${14 - x},${-y} H${x - 14} L${x},0 ${x - 14},${y} H${14 - x} L${-x},0 Z`});
  return svg('rect', {x: -x, y: -y, width: w, height: h, rx: node.kind === 'category' ? 18 : 5});
}

// At a true crossing, break the lower wire for a few pixels. Shared stems,
// arrowheads and T-junctions retain their continuous stroke.
function crossingGaps(wires) {
  const horizontal = [], vertical = [];
  const gaps = wires.map(() => new Map());
  wires.forEach((wire, order) => {
    for (let i = 1; i < wire.points.length; i++) {
      const a = wire.points[i - 1], b = wire.points[i];
      const alongX = a.y === b.y;
      const fixed = alongX ? a.y : a.x;
      const lo = alongX ? Math.min(a.x,b.x) : Math.min(a.y,b.y);
      const hi = alongX ? Math.max(a.x,b.x) : Math.max(a.y,b.y);
      (alongX ? horizontal : vertical).push({wire, order, fixed, lo, hi});
    }
  });
  horizontal.sort((a, b) => a.fixed - b.fixed);
  for (const v of vertical) {
    for (const h of horizontal) {
      if (h.fixed >= v.hi - 7) break;
      if (h.fixed <= v.lo + 7 || v.fixed <= h.lo + 7 || v.fixed >= h.hi - 7) continue;
      if (h.wire.from === v.wire.from || h.wire.to === v.wire.to) continue;
      gaps[Math.max(h.order, v.order)].set(v.fixed + ',' + h.fixed, {cx:v.fixed, cy:h.fixed});
    }
  }
  return gaps;
}

export function mountFlowchart(container, layout, rows) {
  const {items, wires, bounds} = layout;
  const chart = svg('svg', {class: 'v2-flow-svg', 'aria-label': '方案流程图', role: 'group'});
  const id = `v2-flow-arrow-${++chartId}`;
  const defs = svg('defs');
  for (const tone of ['muted', 'ok', 'fault', 'error']) {
    const marker = svg('marker', {id: `${id}-${tone}`, viewBox: '0 0 8 8', refX: 8, refY: 4,
      markerWidth: 7, markerHeight: 7, orient: 'auto', markerUnits: 'userSpaceOnUse', 'data-flow': tone});
    marker.append(svg('path', {class: 'v2-flow-svg-arrow', d: 'M0,0 L8,4 0,8 Z'}));
    defs.append(marker);
  }
  chart.append(defs);

  const text = (cls, x, y, value, attrs) => svg('text', {class: `v2-flow-svg-${cls}`, x, y, ...attrs}, value);
  if (layout.loopGroup) {
    const lg = layout.loopGroup;
    const loopLayer = svg('g', {class: 'v2-flow-svg-loop', 'aria-label': 'ForEach 逐实例独立循环容器'});
    loopLayer.append(
      svg('rect', {class: 'v2-flow-svg-loop-box', x: lg.x, y: lg.y, width: lg.w, height: lg.h, rx: 10}),
      text('loop-tag', lg.x + 12, lg.y + 17, '⟳ ForEach 逐实例独立循环 · 宿主故障隔离'),
    );
    chart.append(loopLayer);
  }
  const paths = svg('g'), labels = svg('g');
  const paintOrder = [...wires].sort((a, b) => Number(a.executed) - Number(b.executed) || Number(b.fault) - Number(a.fault));
  const gaps = crossingGaps(paintOrder);
  const wireEls = [];
  for (const [index, wire] of paintOrder.entries()) {
    const tone = wire.fault ? wire.executed ? 'error' : 'fault' : wire.executed ? 'ok' : 'muted';
    for (const gap of gaps[index].values()) paths.append(svg('circle', {class:'v2-flow-svg-crossing', ...gap, r:3.8}));
    const pathEl = svg('path', {class: 'v2-flow-svg-wire', 'data-flow': tone, d: wire.d, 'marker-end': `url(#${id}-${tone})`});
    paths.append(pathEl);
    let labelEl = null;
    if (wire.showLabel) {
      const labelTone = wire.fault && wire.to.incoming.some(link => link.executed) ? 'error' : tone;
      labelEl = text('label', wire.lx, wire.ly, wire.label, {'text-anchor':'middle', 'data-flow':labelTone});
      labels.append(labelEl);
    }
    wireEls.push({
      pathEl,
      labelEl,
      fault: Boolean(wire.fault),
      fromNode: wire.from.node,
      toNode: wire.to.node,
    });
  }
  chart.append(paths, labels);

  const nodeEls = new Map();
  items.forEach((item, index) => {
    const {node, x, y} = item, row = rows[index];
    const group = svg('g', {class: 'v2-flow-svg-node', transform: `translate(${x} ${y})`, role: 'button',
      'aria-label': row.label, 'data-flow': node.kind === 'system-exit' && row.tone === 'muted' ? 'fault' : row.tone});
    const shape = silhouette(item);
    shape.classList.add('v2-flow-svg-card');
    group.append(svg('title', {}, row.label), shape);
    const displayTitle = node.kind === 'category' ? row.title.split(/[（(／]/u)[0] || row.title : row.title;
    const chars = Array.from(displayTitle);
    const split = item.w < 180 ? 11 : 14;
    const [sourceTitle, filename] = node.kind === 'source' ? row.title.split(/ · (.*)/s) : [];
    const twoLines = filename || (chars.length > split && node.kind !== 'system-exit');
    const first = filename ? sourceTitle : chars.slice(0, twoLines ? split : chars.length).join('');
    group.append(text('title', 0, twoLines ? -7 : -3, first));
    if (twoLines) group.append(text('title', 0, 9, filename
      ? shorten(filename, Math.max(14, 26 - [...filename].filter(char => /[^\x20-\x7e]/u.test(char)).length))
      : shorten(chars.slice(split).join(''), split)));
    const hitEl = row.hit ? svg('rect', {class: 'v2-flow-svg-hit', x: -43, y: 12, width: 86, height: 15, rx: 7.5}) : null;
    if (hitEl) group.append(hitEl);
    const metaY = row.hit ? 23 : item.h <= 60 ? 18 : 26;
    const metaEl = text('meta', 0, metaY, row.hit ? `${row.glyph}  ${row.hit}` : [row.glyph, row.duration].filter(Boolean).join('  '));
    group.append(metaEl);
    const ordinal = node.kind === 'source' ? 'INPUT' : item.number;
    if (ordinal) group.append(text('ordinal', 12 - item.w / 2, -22, ordinal));
    if (isPerInstance(node)) {
      group.append(text('loop-badge', item.w / 2 - 10, -22, '⟳ 逐件'));
    }
    group.addEventListener('click', row.select);
    group.addEventListener('dblclick', row.enter);
    if (row.exportVm) group.addEventListener('contextmenu', event => {
      event.preventDefault();
      row.select();
      row.exportVm(event);
    });
    chart.append(group);
    row.element = group;
    nodeEls.set(node.id, {group, metaEl, hitEl, node});
  });
  container.append(chart);

  let box, drag, dragged = false;
  const show = next => {
    box = next;
    chart.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
  };
  const point = event => new DOMPoint(event.clientX, event.clientY).matrixTransform(chart.getScreenCTM().inverse());
  const fit = () => show(bounds);
  fit();
  chart.addEventListener('wheel', event => {
    event.preventDefault();
    const cursor = point(event);
    const delta = event.deltaY * ([1, 16, chart.clientHeight][event.deltaMode] || 1);
    const scale = clamp(box.w * Math.exp(clamp(delta, -600, 600) * 0.0015), bounds.w / 12, bounds.w * 5) / box.w;
    show({x: cursor.x + (box.x - cursor.x) * scale, y: cursor.y + (box.y - cursor.y) * scale, w: box.w * scale, h: box.h * scale});
  }, {passive: false});
  chart.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    dragged = false;
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, scale: chart.getScreenCTM().a, box};
  });
  chart.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (!(event.buttons & 1)) { stop(event); return; }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!dragged && Math.hypot(dx, dy) < 4) return;
    if (!dragged) chart.setPointerCapture(event.pointerId);
    dragged = true;
    chart.classList.add('is-panning');
    show({...drag.box, x: drag.box.x - dx / drag.scale, y: drag.box.y - dy / drag.scale});
  });
  function stop(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    chart.classList.remove('is-panning');
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) chart.addEventListener(event, stop);
  for (const event of ['click', 'dblclick']) chart.addEventListener(event, e => {
    if (dragged) e.stopPropagation();
  }, true);

  return {
    fit,
    actualSize() {
      const {width: w, height: h} = chart.getBoundingClientRect();
      if (w && h) show({x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h});
    },
    /**
     * In-place live DOM update during execution (zero SVG rebuild, preserves camera pan/zoom).
     */
    updateLiveState(live) {
      if (!live) return;
      const phase = live.phase || '';
      const currentNodeId = live.currentNodeId || null;
      const bySchemeId = new Map((live.nodeStates || []).map(s => [s.nodeId, s]));
      const toneById = new Map();

      for (const [nodeId, entry] of nodeEls) {
        const {group, metaEl, hitEl, node} = entry;
        let nextTone = 'muted';
        let nextMeta = '○';
        let running = false;

        if (node.kind === 'source' || node.kind === 'reference') {
          nextTone = 'ok';
          nextMeta = '✓';
        } else if (node.kind === 'decision') {
          if (phase === 'classifying') {
            nextTone = 'warn';
            nextMeta = '● 分类中…';
            running = true;
          } else if (phase === 'nodes-completed') {
            nextTone = 'muted';
            nextMeta = '○';
          }
        } else if (node.kind === 'category') {
          if (hitEl) hitEl.setAttribute('opacity', '0');
          nextTone = 'muted';
          nextMeta = '○';
        } else if (node.kind === 'system-exit') {
          const anyFault = (live.nodeStates || []).some(s => ['FAULT', 'FAILED', 'TIMEOUT'].includes(s.status));
          nextTone = anyFault ? 'error' : 'fault';
          nextMeta = anyFault ? '✗  FAULT' : '○';
        } else if (node.schemeNodeId) {
          const st = bySchemeId.get(node.schemeNodeId);
          const status = currentNodeId === node.schemeNodeId ? 'RUNNING' : (st?.status || 'PENDING');
          const dur = st?.durationMs ?? st?.execution?.durationMs;
          const durStr = Number.isFinite(dur) ? `${dur.toFixed(1)} ms` : '';
          if (status === 'RUNNING') {
            nextTone = 'warn';
            nextMeta = '● 运行中…';
            running = true;
          } else if (['VALID', 'SUCCEEDED', 'NOT_FOUND', 'COMPLETED'].includes(status)) {
            nextTone = 'ok';
            nextMeta = durStr ? `✓  ${durStr}` : '✓';
          } else if (['FAULT', 'FAILED', 'TIMEOUT'].includes(status)) {
            nextTone = 'error';
            nextMeta = durStr ? `✗  ${durStr}` : '✗  FAULT';
          } else {
            nextTone = 'muted';
            nextMeta = '○';
          }
        }

        group.setAttribute('data-flow', nextTone);
        group.classList.toggle('is-running', running);
        metaEl.textContent = nextMeta;
        toneById.set(nodeId, nextTone);
      }

      for (const w of wireEls) {
        const fromTone = toneById.get(w.fromNode.id) || 'muted';
        const toTone = toneById.get(w.toNode.id) || 'muted';
        let wireTone = w.fault ? 'fault' : 'muted';
        if (w.fault) {
          wireTone = fromTone === 'error' ? 'error' : 'fault';
        } else if (fromTone === 'ok' && (toTone === 'ok' || toTone === 'warn')) {
          wireTone = 'ok';
        } else if (fromTone === 'ok' && toTone === 'error') {
          wireTone = 'error';
        }
        w.pathEl.setAttribute('data-flow', wireTone);
        w.pathEl.setAttribute('marker-end', `url(#${id}-${wireTone})`);
        if (w.labelEl) w.labelEl.setAttribute('data-flow', wireTone);
      }
    },
    move(active, key) {
      if (key === 'j' || key === 'k') return active + (key === 'j' ? 1 : -1);
      const current = items[active];
      const horizontal = key === 'arrowleft' || key === 'arrowright';
      const direction = key === 'arrowleft' || key === 'arrowup' ? -1 : 1;
      const candidates = items.filter(item => horizontal
        ? item.rank === current.rank && (item.x - current.x) * direction > 0
        : (item.rank - current.rank) * direction > 0);
      candidates.sort((a, b) => horizontal ? Math.abs(a.x - current.x) - Math.abs(b.x - current.x)
        : (a.rank - b.rank) * direction || Math.abs(a.x - current.x) - Math.abs(b.x - current.x));
      return candidates.length ? items.indexOf(candidates[0]) : active;
    },
  };
}
