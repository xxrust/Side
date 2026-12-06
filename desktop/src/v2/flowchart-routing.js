// Coordinates are SVG user units. Route ordinary dependencies first, then place
// the fault collector beyond the nodes and detours it actually spans.
const CLEARANCE = 28;
const TRACK = 18;
const overlaps = (a, b, c, d) => a <= d && c <= b;
const isFault = item => item.node.kind === 'system-exit';
const left = item => item.x - item.w / 2;
const right = item => item.x + item.w / 2;
const above = item => item.y - item.h / 2;
const below = item => item.y + item.h / 2;
const point = (x, y) => ({x, y});

function pathPoints(points) {
  const result = [];
  for (const p of points) {
    const last = result.at(-1), prev = result.at(-2);
    if (last && last.x === p.x && last.y === p.y) continue;
    // Keep a reversal (it can occur on a self-loop), remove only pass-through points.
    if (prev && ((prev.x === p.x && last.x === p.x && (p.y - last.y) * (last.y - prev.y) >= 0)
      || (prev.y === p.y && last.y === p.y && (p.x - last.x) * (last.x - prev.x) >= 0))) result.pop();
    result.push(p);
  }
  return result;
}

function roundedPath(points) {
  let d = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i-1], b = points[i], c = points[i+1];
    const radius = Math.min(7, (Math.abs(b.x-a.x) + Math.abs(b.y-a.y)) / 2,
      (Math.abs(c.x-b.x) + Math.abs(c.y-b.y)) / 2);
    d += ` L${b.x - Math.sign(b.x-a.x)*radius},${b.y - Math.sign(b.y-a.y)*radius}`;
    d += ` Q${b.x},${b.y} ${b.x + Math.sign(c.x-b.x)*radius},${b.y + Math.sign(c.y-b.y)*radius}`;
  }
  return d + ` L${points.at(-1).x},${points.at(-1).y}`;
}

function verticalPort(item, x, direction) {
  const taper = item.node.kind === 'decision' ? 1 - 2 * Math.abs(x - item.x) / item.w : 1;
  return point(x, item.y + direction * item.h / 2 * taper);
}

function adjacentRoutes(links, rows, setRoute) {
  const inputs = new Map(), outputs = new Map();
  for (const link of links) {
    if (!inputs.has(link.to)) inputs.set(link.to, []);
    if (!outputs.has(link.from)) outputs.set(link.from, []);
    inputs.get(link.to).push(link);
    outputs.get(link.from).push(link);
  }
  const ports = (peers, opposite, key, item, direction) => {
    const result = new Map();
    for (const [node, group] of peers) {
      group.sort((a, b) => a[key].x - b[key].x);
      // A pure fork or join gets one port. In a mesh, keep independent bindings
      // separate, in the same left-to-right order as their opposite endpoints.
      const common = group.every(link => opposite.get(link[key]).length === 1);
      const gap = Math.min(16, (node.w - 40) / group.length);
      group.forEach((link, i) => {
        const offset = common ? 0 : (i - (group.length - 1)/2) * gap;
        result.set(link, verticalPort(link[item], node.x + offset, direction));
      });
    }
    return result;
  };
  const starts = ports(outputs, inputs, 'to', 'from', 1);
  const ends = ports(inputs, outputs, 'from', 'to', -1);
  const channels = new Map();
  for (const link of links) {
    const a = starts.get(link), b = ends.get(link);
    if (a.x === b.x) { setRoute(link, [a, b]); continue; }
    const rank = link.from.rank;
    if (!channels.has(rank)) channels.set(rank, []);
    const lanes = channels.get(rank);
    const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
    let lane = lanes.find(entries => entries.every(e =>
      !overlaps(lo-8, hi+8, e.lo, e.hi) ||
      (e.from === link.from && e.start === a.x) || (e.to === link.to && e.end === b.x)));
    if (!lane) { lane = []; lanes.push(lane); }
    lane.push({link, from:link.from, to:link.to, lo, hi, start:a.x, end:b.x});
  }
  for (const [rank, lanes] of channels) {
    const low = rows[rank].bottom, high = rows[rank+1].top;
    const gap = Math.min(13, (high-low-24) / lanes.length);
    lanes.forEach((lane, index) => {
      const y = (low + high) / 2 + (index - (lanes.length-1)/2) * gap;
      for (const {link} of lane) {
        const a = starts.get(link), b = ends.get(link);
        setRoute(link, [a, point(a.x, y), point(b.x, y), b]);
      }
    });
  }
}

// Prefer entering the flank directly. An interior node exits through the free
// space between rows when a sibling blocks the horizontal approach.
function approach(item, rail, direction, row, portY = item.y) {
  const side = Math.sign(rail - item.x);
  const taper = item.node.kind === 'decision' ? 1 - 2*Math.abs(portY - item.y)/item.h : 1;
  const edge = item.x + side * item.w/2 * taper;
  if ((rail-edge)*side > 5 && !row.items.some(other => other !== item &&
      overlaps(Math.min(rail, edge), Math.max(rail, edge), left(other)-5, right(other)+5))) {
    return [point(edge, portY), point(rail, portY)];
  }
  const p = verticalPort(item, item.x, direction);
  const y = direction > 0 ? row.bottom + 12 : row.top - 12;
  return [p, point(p.x, y), point(rail, y)];
}

function detour(link, rows, tracks, sidePorts) {
  const {from, to} = link;
  const lo = Math.min(from.rank, to.rank), hi = Math.max(from.rank, to.rank);
  const span = rows.slice(lo, hi + 1);
  const obstacles = span.slice(1, -1).flatMap(row => row.items);
  const busy = tracks.filter(t => overlaps(lo, hi, t.lo, t.hi));
  const xs = new Set([from.x, to.x]);
  for (const item of span.flatMap(row => row.items)) {
    xs.add(left(item) - CLEARANCE); xs.add(right(item) + CLEARANCE);
  }
  for (const row of span) {
    for (let i = 1; i < row.items.length; i++) {
      xs.add((right(row.items[i-1]) + left(row.items[i])) / 2);
    }
  }
  for (const {x} of busy) { xs.add(x-TRACK); xs.add(x+TRACK); }
  const direction = to.rank >= from.rank ? 1 : -1;
  let best;
  for (const x of xs) {
    if (obstacles.some(n => x > left(n)-TRACK && x < right(n)+TRACK) || busy.some(t => Math.abs(t.x-x) < TRACK)) continue;
    if (from === to && x >= left(from) && x <= right(from)) continue;
    const flank = (n, reverse) => {
      const key = x < n.x ? 'west' : 'east';
      const used = sidePorts.get(n)?.[key] || 0;
      const offset = (used % 2 ? 1 : -1) * Math.ceil(used/2)*10;
      const y = from === to ? n.y + (reverse ? -1 : 1)*n.h/4 : n.y + Math.max(-n.h/3, Math.min(n.h/3, offset));
      return approach(n, x, reverse ? -direction : direction, rows[n.rank], y);
    };
    const a = flank(from, false), b = flank(to, true);
    const points = pathPoints([...a, ...b.reverse()]);
    const length = points.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x-points[i].x) + Math.abs(p.y-points[i].y), 0);
    const shortLead = [points[0], points.at(-1)].some(p => p.x !== x && Math.abs(p.x-x) < TRACK);
    const cost = length + (points.length-2)*16 + (shortLead ? 40 : 0) + (x > from.x ? 1 : 0);
    if (!best || cost < best.cost) best = {x, points, cost};
  }
  const {x, points} = best;
  for (const [item, p] of [[from, points[0]], [to, points.at(-1)]]) {
    if (p.x === item.x) continue;
    if (!sidePorts.has(item)) sidePorts.set(item, {west:0, east:0});
    sidePorts.get(item)[p.x < item.x ? 'west' : 'east']++;
  }
  tracks.push({x, lo, hi});
  return points;
}

// A skip edge leaving an interior card can share a row gap with ordinary
// forks and with another skip edge. Separate unrelated horizontal runs there.
function separateGutters(routes, rows) {
  const occupied = new Map();
  for (const [link, points] of routes) {
    for (let i = 1; i < points.length - 2; i++) {
      const a = points[i], b = points[i + 1];
      if (a.y !== b.y) continue;
      const rank = rows.findIndex((row, r) => row && row.bottom < a.y && a.y < rows[r+1]?.top);
      if (rank === -1) continue;
      const low = rows[rank].bottom + 10, high = rows[rank+1].top - 10;
      if (!occupied.has(rank)) occupied.set(rank, []);
      const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
      const obstacles = occupied.get(rank).filter(r => overlaps(lo-5, hi+5, r.lo, r.hi) &&
        !(r.from === link.from && r.startX === a.x) && !(r.to === link.to && r.endX === b.x));
      const desired = a.y;
      let chosen = desired, best = Infinity;
      for (const y of [desired, low, high, ...obstacles.flatMap(r => [r.y-10, r.y+10])]) {
        if (y < low || y > high) continue;
        const crowding = obstacles.reduce((sum, r) => sum + Math.max(0,10-Math.abs(r.y-y)), 0);
        const cost = crowding*100 + Math.abs(y-desired);
        if (cost < best) { best = cost; chosen = y; }
      }
      a.y = b.y = chosen;
      occupied.get(rank).push({from:link.from, to:link.to, startX:a.x, endX:b.x, lo, hi, y:chosen});
    }
  }
}

function labelRoutes(wires, items) {
  const rect = (x, y, w, h) => ({x, y, w, h});
  const hit = (a, b) => a.x < b.x+b.w && a.x+a.w > b.x && a.y < b.y+b.h && a.y+a.h > b.y;
  const boxes = items.map(n => rect(left(n)-3, above(n)-3, n.w+6, n.h+6));
  const segments = wires.flatMap(wire => wire.points.slice(1).map((b,i) => {
    const a = wire.points[i];
    return rect(Math.min(a.x,b.x)-1,Math.min(a.y,b.y)-1,Math.abs(a.x-b.x)+2,Math.abs(a.y-b.y)+2);
  }));
  const labels = [], bands = new Map();
  const band = y => Math.floor(y / 80);
  const indexBox = (box, weight) => {
    const obstacle = {box, weight};
    for (let i = band(box.y); i <= band(box.y+box.h); i++) {
      if (!bands.has(i)) bands.set(i, []);
      bands.get(i).push(obstacle);
    }
  };
  for (const box of boxes) indexBox(box, 10000);
  for (const box of segments) indexBox(box, 150);
  for (const w of wires.filter(w => w.showLabel)) {
    const width = [...w.label].reduce((sum, char) => sum + (char.codePointAt(0) > 255 ? 11 : 7), 0) + 6;
    let best;
    const tryLabel = (cx, cy, cost) => {
      const box = rect(cx-width/2,cy-8,width,16);
      let score = cost;
      for (let i = band(box.y); i <= band(box.y+box.h); i++) {
        for (const obstacle of bands.get(i) || []) {
          if (i !== band(Math.max(box.y, obstacle.box.y))) continue;
          if (hit(box, obstacle.box)) score += obstacle.weight;
        }
      }
      if (!best || score < best.score) best = {box,score,cx,cy};
    };
    for (let i=1; i<w.points.length; i++) {
      const a=w.points[i-1], b=w.points[i], vertical=a.x===b.x;
      const length = Math.abs(b.x-a.x) + Math.abs(b.y-a.y);
      for (const t of [0.5, 0.28, 0.72]) {
        const x=a.x+(b.x-a.x)*t, y=a.y+(b.y-a.y)*t;
        const finalSegment = i === w.points.length-1;
        const terminal = w.fault || w.to.node.kind === 'category';
        const cost = 10*Math.abs(t-0.5) + (terminal && !finalSegment ? 85 : 0) +
          (length < (vertical ? 26 : width+8) ? 35 : 0) + (vertical ? 0 : 2);
        if (vertical) {
          const side = x < Math.min(w.from.x, w.to.x) ? -1 : 1;
          tryLabel(x + side*(width/2+7), y, cost);
          tryLabel(x - side*(width/2+7), y, cost+1);
        } else {
          tryLabel(x, y-11, cost);
          tryLabel(x, y+11, cost+2);
        }
      }
    }
    Object.assign(w, {lx:best.cx, ly:best.cy+4});
    labels.push(best.box);
    indexBox(best.box, 3000);
  }
  return labels;
}

export function routeFlowchart(layers, links) {
  const rows = layers.map(layer => ({
    items:layer.filter(item => !isFault(item)), top:Math.min(...layer.map(above)), bottom:Math.max(...layer.map(below)),
  }));
  const tracks = [], sidePorts = new Map(), routes = new Map();
  const setRoute = (link, points) => routes.set(link, pathPoints(points));
  const sameRank = new Map();
  for (const link of links) {
    if (link.from !== link.to && link.from.rank === link.to.rank && !isFault(link.from) && !isFault(link.to)) {
      const rank = link.from.rank;
      if (!sameRank.has(rank)) sameRank.set(rank, []);
      sameRank.get(rank).push(link);
    }
  }
  for (const [rank, peers] of sameRank) {
    const row = rows[rank], gutter = rows[rank-1] ? row.top - rows[rank-1].bottom : 70;
    peers.forEach((link, i) => {
      const {from, to} = link, side = Math.sign(to.x - from.x);
      const blockers = row.items.some(n => n !== from && n !== to && (n.x-from.x)*side > 0 && (n.x-to.x)*side < 0);
      if (!blockers) {
        setRoute(link, [point(from.x+side*from.w/2, from.y), point(to.x-side*to.w/2, to.y)]);
      } else {
        const y = row.top - 10 - (gutter-20)*(i+1)/(peers.length+1);
        setRoute(link, [verticalPort(from,from.x,-1), point(from.x,y), point(to.x,y), verticalPort(to,to.x,-1)]);
      }
    });
  }
  const ordinary = links.filter(link => !isFault(link.to) && !isFault(link.from));
  const adjacent = ordinary.filter(({from,to}) => to.rank === from.rank+1);
  adjacentRoutes(adjacent, rows, setRoute);
  for (const link of ordinary) if (!routes.has(link)) setRoute(link, detour(link, rows, tracks, sidePorts));

  const items = layers.flat();
  for (const fault of items.filter(isFault)) {
    const ranks = [fault.rank, ...fault.incoming.map(link => link.from.rank)];
    const lo = Math.min(...ranks), hi = Math.max(...ranks);
    const reach = rows.slice(lo,hi+1).flatMap(row => row.items).map(right);
    const outside = tracks.filter(t => overlaps(lo,hi,t.lo,t.hi)).map(t => t.x);
    const rail = Math.max(0, ...reach, ...outside) + CLEARANCE;
    fault.x = rail + 60 + fault.w/2;
    const tip = point(left(fault), fault.y);
    for (const link of fault.incoming) {
      const {from} = link;
      if (isFault(from)) continue;
      const y = from.y - (sidePorts.get(from)?.east ? 14 : 0);
      const lead = approach(from, rail, from.rank <= fault.rank ? 1 : -1, rows[from.rank], y);
      setRoute(link, [...lead, point(rail,tip.y), tip]);
    }
    rows[fault.rank].items.push(fault);
  }
  for (const link of links) if (!routes.has(link)) setRoute(link, detour(link, rows, tracks, sidePorts));
  separateGutters(routes, rows);
  const wires = links.map(link => {
    const fault = isFault(link.to), points = routes.get(link);
    return {...link, fault, points, d:roundedPath(points), showLabel:!fault || link === link.to.incoming[0]};
  });
  const labels = labelRoutes(wires, items);
  const points = wires.flatMap(w => w.points);
  for (const item of items) points.push(point(left(item),above(item)),point(right(item),below(item)));
  for (const b of labels) points.push(point(b.x,b.y),point(b.x+b.w,b.y+b.h));
  let x=0, y=0, x2=0, y2=0;
  for (const p of points) {
    x=Math.min(x,p.x); y=Math.min(y,p.y); x2=Math.max(x2,p.x); y2=Math.max(y2,p.y);
  }
  return {wires, bounds:{x:x-26, y:y-26, w:x2-x+52, h:y2-y+52}};
}
