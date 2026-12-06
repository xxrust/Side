import {rectCorners} from './mark-geometry.js';

/**
 * AgentCV v2 Bidirectional Visual <-> Ghostty Reference Protocol.
 *
 * - Monotonic #1, #2, #3 anchor allocation per (assetId, imageRev) (never recycled on delete/undo).
 * - Human-readable chips (@未焊_23#1 / #1) backed by immutable canonical URIs (agentcv://roi/...).
 * - Lazy pixel materialization planner: clean overview + native crops + pairwise union crop
 *   (so vision models see the material BETWEEN #1 and #2 at full resolution!).
 * - Reverse parser for terminal link tokens: [img:...], [roi:...], [overlay:...], [run:...], [node:...], [diff:a|b].
 */

export class AnchorAllocator {
  constructor(initialHighWater = {}) {
    this.highWater = new Map(Object.entries(initialHighWater));
  }

  frameKey(imageRef) {
    return `${imageRef?.assetId || 'unknown'}::${imageRef?.revision || 'v0'}::${imageRef?.frame ?? 0}`;
  }

  next(imageRef) {
    const key = this.frameKey(imageRef);
    const nextNum = (this.highWater.get(key) || 0) + 1;
    this.highWater.set(key, nextNum);
    return nextNum;
  }

  observeExisting(imageRef, number) {
    const key = this.frameKey(imageRef);
    const cur = this.highWater.get(key) || 0;
    if (Number.isInteger(number) && number > cur) {
      this.highWater.set(key, number);
    }
  }

  highWaterFor(imageRef) {
    return this.highWater.get(this.frameKey(imageRef)) || 0;
  }

  snapshot() {
    return Object.fromEntries(this.highWater.entries());
  }
}

export function canonicalUri(kind, {projectId = 'local', assetId = '', imageRev = 'v0', frame = 0, markId = '', markRev = '1', id = ''} = {}) {
  if (kind === 'roi' || kind === 'ann') {
    return `agentcv://${kind}/${encodeURIComponent(assetId)}/${encodeURIComponent(imageRev)}/${frame}/${encodeURIComponent(markId)}/${encodeURIComponent(markRev)}`;
  }
  if (kind === 'img') {
    return `agentcv://img/${encodeURIComponent(assetId)}/${encodeURIComponent(imageRev)}/${frame}`;
  }
  return `agentcv://${kind}/${encodeURIComponent(projectId)}/${encodeURIComponent(id || assetId)}`;
}

export function formatQuoteToken({kind = 'roi', imageName = '', number = null, id = ''}) {
  const cleanName = String(imageName || '').replace(/[\s[\]|]/g, '_');
  if (kind === 'roi' && number != null) {
    return cleanName ? `@roi:${cleanName}#${number}` : `#${number}`;
  }
  if (kind === 'img') return `@img:${cleanName || id}`;
  return `@${kind}:${id || cleanName}`;
}

/**
 * Parse human prompt text for shorthand (#1, #2) and qualified (@roi:未焊_23.bmp#1, @img:...)
 * references, respecting CJK boundaries ("看#1和#2" resolves; "abc#1x", `code #1`, and \#1 stay literal).
 */
export function parsePromptReferences(text = '') {
  const results = [];
  if (!text) return results;

  // Mask inline code spans (`...`) and escaped \# / \@
  const masked = [];
  let inCode = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length && (text[i + 1] === '#' || text[i + 1] === '@')) {
      masked.push(' ', ' ');
      i++;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      masked.push(' ');
      continue;
    }
    masked.push(inCode ? ' ' : ch);
  }
  const clean = masked.join('');

  // 1) Qualified @kind:target tokens
  const qualifiedRe = /@(img|roi|ann|overlay|diff|node|run):([^\s@[\]`]+)/g;
  const covered = [];
  let m;
  while ((m = qualifiedRe.exec(clean)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    covered.push([start, end]);
    const kind = m[1];
    const body = m[2];
    const hashIdx = body.lastIndexOf('#');
    const number = hashIdx > 0 && /^[1-9]\d*$/.test(body.slice(hashIdx + 1)) ? Number(body.slice(hashIdx + 1)) : null;
    results.push({
      kind,
      raw: text.slice(start, end),
      start,
      end,
      qualified: true,
      target: number != null ? body.slice(0, hashIdx) : body,
      number,
    });
  }

  // 2) Shorthand #n tokens (valid after start/whitespace/punctuation/CJK, before end/whitespace/punctuation/CJK)
  const isAsciiWord = ch => ch && /[A-Za-z0-9_]/.test(ch);
  const shortRe = /#([1-9]\d*)/g;
  while ((m = shortRe.exec(clean)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (covered.some(([s, e]) => start >= s && end <= e)) continue;
    const prev = start > 0 ? clean[start - 1] : '';
    const next = end < clean.length ? clean[end] : '';
    if (isAsciiWord(prev) || isAsciiWord(next)) continue;
    results.push({
      kind: 'roi',
      raw: text.slice(start, end),
      start,
      end,
      qualified: false,
      target: null,
      number: Number(m[1]),
    });
  }

  results.sort((a, b) => a.start - b.start);
  return results;
}

function geometryBox(g) {
  if (!g) return null;
  if (g.kind === 'rect') {
    const points = rectCorners(g);
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    return {minX:Math.min(...xs), minY:Math.min(...ys), maxX:Math.max(...xs), maxY:Math.max(...ys)};
  }
  if (g.kind === 'point') {
    if (!g.p || !Number.isFinite(g.p.x) || !Number.isFinite(g.p.y)) return null;
    return {minX: g.p.x - 1, minY: g.p.y - 1, maxX: g.p.x + 1, maxY: g.p.y + 1};
  }
  if (g.kind === 'circle') {
    const {center, r} = g;
    if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(r) || r <= 0) return null;
    return {minX: center.x - r, minY: center.y - r, maxX: center.x + r, maxY: center.y + r};
  }
  if (g.kind === 'arrow' || g.kind === 'line' || g.kind === 'measure') {
    return {
      minX: Math.min(g.ends[0].x, g.ends[1].x),
      minY: Math.min(g.ends[0].y, g.ends[1].y),
      maxX: Math.max(g.ends[0].x, g.ends[1].x),
      maxY: Math.max(g.ends[0].y, g.ends[1].y),
    };
  }
  if ((g.kind === 'polygon' || g.kind === 'polyline') && Array.isArray(g.vertices) && g.vertices.length) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of g.vertices) {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
    }
    return {minX, minY, maxX, maxY};
  }
  return null;
}

function paddedWindow(box, width, height) {
  const longest = Math.max(1, box.maxX - box.minX, box.maxY - box.minY);
  const pad = Math.max(16, Math.ceil(0.125 * longest));
  const x0 = Math.max(0, Math.floor(box.minX) - pad);
  const y0 = Math.max(0, Math.floor(box.minY) - pad);
  const x1 = Math.min(width, Math.ceil(box.maxX) + pad);
  const y1 = Math.min(height, Math.ceil(box.maxY) + pad);
  return {x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0)};
}

function tileWindow(win, maxTileSize, overlap = 32) {
  if (win.width <= maxTileSize && win.height <= maxTileSize) {
    return [{...win, tileIndex: 0}];
  }
  const step = Math.max(1, maxTileSize - overlap);
  const tiles = [];
  let idx = 0;
  for (let ty = win.y; ty < win.y + win.height; ty += step) {
    const th = Math.min(maxTileSize, win.y + win.height - ty);
    for (let tx = win.x; tx < win.x + win.width; tx += step) {
      const tw = Math.min(maxTileSize, win.x + win.width - tx);
      tiles.push({x: tx, y: ty, width: tw, height: th, tileIndex: idx++});
      if (tx + tw >= win.x + win.width) break;
    }
    if (ty + th >= win.y + win.height) break;
  }
  return tiles;
}

/**
 * Lazy pixel materialization planner (pure math, zero DOM):
 * Produces:
 *  - 1 clean overview with exact source->overview affine scale
 *  - 1 native-res padded crop per referenced mark
 *  - 1 pairwise/multi-mark union crop when >= 2 marks share this frame
 *  - Structured floating-point geometry manifest
 * Deduplicates identical windows; checks adapter image budget cleanly.
 */
export function planLazyPixelPayload(frame, marks = [], limits = {}) {
  const overviewMax = Math.max(256, Number(limits.overviewMaxEdge) || 1280);
  const nativeTileMax = Math.max(128, Number(limits.nativeTileMaxEdge) || 1024);
  const maxImages = Math.max(2, Number(limits.maxImages) || 16);

  const W = Math.max(1, Number(frame.width) || 1);
  const H = Math.max(1, Number(frame.height) || 1);
  const scale = Math.min(1, overviewMax / Math.max(W, H));
  const ovW = Math.max(1, Math.round(W * scale));
  const ovH = Math.max(1, Math.round(H * scale));

  const overview = {
    kind: 'overview',
    sourceWidth: W,
    sourceHeight: H,
    width: ovW,
    height: ovH,
    sourceToOverviewMatrix: [ovW / W, 0, 0, 0, ovH / H, 0],
  };

  const windows = [];
  const seenKey = new Set();
  const addWindow = (label, role, win, markNumbers) => {
    const tiles = tileWindow(win, nativeTileMax, 32);
    for (const t of tiles) {
      const key = `${t.x},${t.y},${t.width},${t.height}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      windows.push({
        kind: role,
        label,
        markNumbers,
        ...t,
      });
    }
  };

  const validBoxes = [];
  const geometryManifest = [];
  for (const mark of marks) {
    const box = geometryBox(mark.geometry);
    if (!box) continue;
    validBoxes.push(box);
    const win = paddedWindow(box, W, H);
    addWindow(`#${mark.number}`, 'roi-crop', win, [mark.number]);
    geometryManifest.push({
      id: mark.id,
      number: mark.number,
      uri: mark.uri || canonicalUri('roi', {assetId: frame.assetId, imageRev: frame.revision, frame: frame.frame ?? 0, markId: mark.id, markRev: mark.revision || '1'}),
      kind: mark.geometry.kind,
      geometry: mark.geometry,
      label: mark.label || '',
      calibrationRev: mark.calibrationRev || null,
      cropOrigin: {x: win.x, y: win.y, width: win.width, height: win.height},
    });
  }

  // Pairwise / multi-mark union window so the model sees pixels BETWEEN marks at native resolution
  if (validBoxes.length >= 2) {
    const unionBox = {
      minX: Math.min(...validBoxes.map(b => b.minX)),
      minY: Math.min(...validBoxes.map(b => b.minY)),
      maxX: Math.max(...validBoxes.map(b => b.maxX)),
      maxY: Math.max(...validBoxes.map(b => b.maxY)),
    };
    const unionWin = paddedWindow(unionBox, W, H);
    addWindow(marks.map(m => `#${m.number}`).join('+'), 'union-crop', unionWin, marks.map(m => m.number));
  }

  const requiredCount = 1 + windows.length;
  return {
    ok: requiredCount <= maxImages,
    requiredCount,
    maxImages,
    overview,
    crops: windows,
    geometryManifest,
  };
}

/**
 * Reverse parser for Ghostty terminal output links:
 * Matches [img:...], [roi:...], [overlay:...], [run:...], [node:...], [diff:left|right]
 * and @roi:... / @img:... tokens so clicking or hovering inside ghostty-web links to the Vision Stage.
 */
export function parseTerminalTokens(line = '') {
  const tokens = [];
  if (!line) return tokens;
  const re = /\[(img|roi|overlay|run|node|diff):([^\s[\]]+)\]|@(img|roi|overlay|run|node|diff):([^\s[\]@`]+)/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    const bracketed = Boolean(m[1]);
    const kind = m[1] || m[3];
    const payload = m[2] || m[4];
    if (kind === 'diff') {
      const parts = payload.split('|').filter(Boolean);
      if (parts.length !== 2) continue;
      tokens.push({kind, raw: m[0], start: m.index, end: m.index + m[0].length, operands: parts, bracketed});
    } else {
      if (payload.includes('|')) continue;
      tokens.push({kind, raw: m[0], start: m.index, end: m.index + m[0].length, operands: [payload], bracketed});
    }
  }
  return tokens;
}
