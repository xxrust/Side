const COL_GAP = 40;
const ROW_GAP = 76;
const PAD = 28;
const svgNS = 'http://www.w3.org/2000/svg';
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
let chartId = 0;

function svg(tag, attributes = {}, text) {
  const element = document.createElementNS(svgNS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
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
  if (/共用|共享/.test(from.title) || /shared_/i.test(edge.label || '')) return '共享定位';
  if (edge.kind === 'contains') return '子步骤';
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
    to.pending++;
  }
  const queue = [...byId.values()].filter(item => !item.pending);
  for (const item of queue) {
    for (const {to} of item.outgoing) {
      to.rank = Math.max(to.rank, item.rank + 1);
      if (--to.pending === 0) queue.push(to);
    }
  }

  const layers = [];
  const items = [...byId.values()];
  const isFault = ({node}) => node.kind === 'system-exit';
  const lastRank = queue.reduce((max, item) => Math.max(max, item.rank), -1);
  const decisionRank = items.find(({node}) => node.kind === 'decision')?.rank ?? 0;
  for (const item of items) {
    if (item.pending) item.rank = lastRank + 1;
    if (item.node.kind === 'system-exit') item.rank = Math.max(item.rank, decisionRank);
    (layers[item.rank] ??= []).push(item);
  }

  let step = 0, top = 0, left = 0, right = 0, faultRail = 0;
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
    if (main.length) {
      left = Math.min(left, -total / 2);
      right = Math.max(right, total / 2);
    }
    faultRail = Math.max(faultRail, right + COL_GAP);
    let faultX = faultRail + 52;
    for (const item of layer.filter(isFault)) {
      item.x = faultX + item.w / 2;
      item.rail = faultRail;
      faultX += item.w + COL_GAP;
    }
    if (faultX > faultRail + 52) right = faultX - COL_GAP;
    top += height + ROW_GAP;
  }

  function port(item, link, outgoing) {
    const siblings = (outgoing ? item.outgoing : item.incoming)
      .filter(edge => edge.to.node.kind !== 'system-exit')
      .sort((a, b) => outgoing ? a.to.x - b.to.x : a.from.x - b.from.x);
    const spacing = Math.min(18, item.w / Math.max(1, siblings.length * 3));
    const offset = link.to.rail !== undefined ? item.w / 3 : (siblings.indexOf(link) - (siblings.length - 1) / 2) * spacing;
    const halfHeight = item.h / 2 * (item.node.kind === 'decision' ? 1 - Math.abs(offset) / (item.w / 2) : 1);
    return {x: item.x + offset, y: item.y + (outgoing ? halfHeight : -halfHeight)};
  }

  const wires = links.map(link => {
    const {from, to} = link;
    const start = port(from, link, true), end = port(to, link, false);
    const mid = from.y + Math.max(...layers[from.rank].map(item => item.h)) / 2 + ROW_GAP / 2;
    if (to.rail !== undefined) {
      const tip = to.x - to.w / 2;
      const outside = layers[from.rank].every(item => isFault(item) || item.x <= from.x);
      const lead = outside ? `M${from.x + from.w / 2},${from.y}` : `M${start.x},${start.y} V${mid + 16}`;
      return {...link, d: `${lead} H${to.rail} V${to.y} H${tip}`,
        lx: (to.rail + tip) / 2, ly: to.y - 10, fault: true,
        showLabel: link === (to.incoming.find(edge => edge.executed) || to.incoming[0])};
    }
    if (to.rank !== from.rank + 1) {
      const rail = left -= 22;
      const entry = to.y - Math.max(...layers[to.rank].map(item => item.h)) / 2 - ROW_GAP / 3;
      return {...link, d: `M${start.x},${start.y} V${mid} H${rail} V${entry} H${end.x} V${end.y}`,
        lx: rail - 4, ly: (mid + entry) / 2, anchor: 'end', showLabel: true};
    }
    const converge = to.incoming.length > 1;
    const lane = mid + clamp((Math.abs(end.x - start.x) - 70) / 8, -9, 14);
    return {...link, d: `M${start.x},${start.y} V${lane} H${end.x} V${end.y}`,
      lx: converge ? start.x : end.x, ly: converge ? start.y + 16 : end.y - 9, showLabel: true};
  });
  const ordered = layers.flatMap(layer => layer.slice().sort((a, b) => a.x - b.x));
  const bounds = {x: left - PAD - (wires.some(w => w.anchor) ? 130 : 0), y: -PAD - ROW_GAP / 3};
  bounds.w = right + PAD - bounds.x;
  bounds.h = Math.max(PAD * 2, top + PAD - ROW_GAP / 3 - bounds.y);
  return {items: ordered, wires, bounds};
}

function silhouette({node, w, h}) {
  const x = w / 2, y = h / 2;
  if (node.kind === 'decision') return svg('path', {d: `M0,${-y} L${x},0 0,${y} ${-x},0 Z`});
  if (node.kind === 'system-exit') return svg('path', {d: `M${14 - x},${-y} H${x - 14} L${x},0 ${x - 14},${y} H${14 - x} L${-x},0 Z`});
  return svg('rect', {x: -x, y: -y, width: w, height: h, rx: node.kind === 'category' ? 18 : 5});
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
  const paths = svg('g'), labels = svg('g');
  for (const wire of [...wires].sort((a, b) => Number(a.executed) - Number(b.executed))) {
    const tone = wire.fault ? wire.executed ? 'error' : 'fault' : wire.executed ? 'ok' : 'muted';
    paths.append(svg('path', {class: 'v2-flow-svg-wire', 'data-flow': tone, d: wire.d, 'marker-end': `url(#${id}-${tone})`}));
    if (wire.showLabel) labels.append(text('label', wire.lx, wire.ly, wire.label, {'text-anchor': wire.anchor || 'middle', 'data-flow': tone}));
  }
  chart.append(paths, labels);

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
    if (row.hit) group.append(svg('rect', {class: 'v2-flow-svg-hit', x: -43, y: 12, width: 86, height: 15, rx: 7.5}));
    const metaY = row.hit ? 23 : item.h <= 60 ? 18 : 26;
    group.append(text('meta', 0, metaY, row.hit ? `${row.glyph}  ${row.hit}` : [row.glyph, row.duration].filter(Boolean).join('  ')));
    const ordinal = node.kind === 'source' ? 'INPUT' : item.number;
    if (ordinal) group.append(text('ordinal', 12 - item.w / 2, -22, ordinal));
    group.addEventListener('click', row.select);
    group.addEventListener('dblclick', row.enter);
    chart.append(group);
    row.element = group;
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
