/**
 * Touchscreen WYSIWYG Vector Canvas for Factory Runtime HMI.
 * Renders the workpiece image + semantically anchored overlays with:
 * - Strict image coordinate alignment (image naturalWidth/naturalHeight == overlay pixel space)
 * - Closed contour rendering for lid/pkg/rim/pad loops + subtle dots for pixel support clouds
 * - Linear tolerance bands (green pass zone + crimson overrun segment) along distance vectors
 * - Scalar value capsules + overrun arrows next to feature contours
 * - Orange dashed search ROI box for NOT_FOUND items
 * - Clean suppression of BLOCKED_UPSTREAM downstream geometry
 * - Auto-focus zoom to selected check / instance + reverse tap picking
 */

const STATE_COLOR = {
  PASS: '#34d399',
  OK: '#34d399',
  NG: '#f87171',
  MONITOR: '#38bdf8',
  NOT_FOUND: '#fb923c',
  UNKNOWN: '#fb923c',
  BLOCKED_UPSTREAM: '#64748b',
  FAULT: '#eab308',
  EMPTY: '#475569',
  EXCLUDED: '#a78bfa',
};

const SIDE_SHORT = {top: '上', bottom: '下', left: '左', right: '右'};

function pointsOf(overlay) {
  const pts = overlay?.geometry?.points || [];
  return pts.map(p => (Array.isArray(p) ? {x: p[0], y: p[1]} : {x: p?.x, y: p?.y}))
    .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
}

function boundsOf(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return Number.isFinite(minX) ? {minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2} : null;
}

function distPointToSegment(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - a.x, py - a.y);
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

function isWeldCheck(checkId) {
  return typeof checkId === 'string' && checkId.startsWith('chk_weld_');
}

export class WysiwygCanvas {
  constructor({onPick, mode = 'setup'} = {}) {
    this.onPick = onPick;
    this.mode = mode;
    this.root = document.createElement('div');
    this.root.className = 'fh-canvas-wrap';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'fh-canvas';
    this.root.append(this.canvas);

    this.sample = null;
    this.evaluation = null;
    this.selectedWorkpieceId = null;
    this.selectedCheckId = null;
    this.selectedInstanceId = null;
    this.focusOnly = false;

    this.image = null;
    this.imageUrl = null;
    this.camera = {scale: 1, tx: 0, ty: 0};
    this.drag = null;

    this._bindInteractions();
    if (typeof ResizeObserver === 'function') {
      this._ro = new ResizeObserver(() => this.render());
      this._ro.observe(this.root);
    }
  }

  setData({sample, evaluation, selectedWorkpieceId = null, selectedCheckId = null, selectedInstanceId = null, autoFocus = false}) {
    const sampleChanged = this.sample?.id !== sample?.id || this.imageUrl !== sample?.imageUrl;
    this.sample = sample || null;
    this.evaluation = evaluation || null;
    this.selectedWorkpieceId = selectedWorkpieceId;
    this.selectedCheckId = selectedCheckId;
    this.selectedInstanceId = selectedInstanceId;

    if (sampleChanged) {
      this.imageUrl = sample?.imageUrl || null;
      this.image = null;
      if (this.imageUrl && typeof Image === 'function') {
        const img = new Image();
        img.onload = () => {
          if (this.imageUrl !== sample?.imageUrl) return;
          this.image = img;
          this.fit();
        };
        img.src = this.imageUrl;
      }
      this.fit();
    } else if (autoFocus) {
      if (selectedWorkpieceId || selectedCheckId) this.focusSelection();
      else this.fit();
    }
    this.render();
  }

  fit() {
    const {w, h} = this._viewportSize();
    const iw = this.image?.naturalWidth || this.sample?.width || 1280;
    const ih = this.image?.naturalHeight || this.sample?.height || 1024;
    if (w <= 0 || h <= 0) return;
    const pad = 20;
    const scale = Math.min((w - pad * 2) / iw, (h - pad * 2) / ih);
    this.camera.scale = Math.max(0.05, scale);
    this.camera.tx = (w - iw * this.camera.scale) / 2;
    this.camera.ty = (h - ih * this.camera.scale) / 2;
    this.render();
  }

  zoomBy(factor) {
    const {w, h} = this._viewportSize();
    const cx = w / 2, cy = h / 2;
    const next = Math.max(0.08, Math.min(6, this.camera.scale * factor));
    const ratio = next / this.camera.scale;
    this.camera.tx = cx - (cx - this.camera.tx) * ratio;
    this.camera.ty = cy - (cy - this.camera.ty) * ratio;
    this.camera.scale = next;
    this.render();
  }

  focusSelection() {
    if (!this.sample || (!this.selectedCheckId && !this.selectedWorkpieceId)) { this.fit(); return; }
    const matching = this._matchingOverlays(this.selectedCheckId, this.selectedInstanceId, this.selectedWorkpieceId);
    const allPts = matching.flatMap(pointsOf);
    const box = boundsOf(allPts);
    if (!box) { this.fit(); return; }
    const {w, h} = this._viewportSize();
    if (w <= 0 || h <= 0) return;
    const padX = Math.max(90, box.w * 0.4);
    const padY = Math.max(90, box.h * 0.4);
    const targetW = Math.max(220, box.w + padX * 2);
    const targetH = Math.max(200, box.h + padY * 2);
    const scale = Math.min(w / targetW, h / targetH, 3.2);
    this.camera.scale = Math.max(0.15, scale);
    this.camera.tx = w / 2 - box.cx * this.camera.scale;
    this.camera.ty = h / 2 - box.cy * this.camera.scale;
    this.render();
  }

  _matchingOverlays(checkId, instanceId, workpieceId = null) {
    const allOverlays = (this.sample?.overlays || []).filter(o => o.role !== 'support');
    const overlays = workpieceId
      ? allOverlays.filter(o => (o.workpieceId || o.instanceId) === workpieceId)
      : allOverlays;
    if (!checkId) return overlays.length ? overlays : allOverlays;
    const pool = overlays.length ? overlays : allOverlays;
    const wpRes = workpieceId ? this.evaluation?.workpieceResults?.find(w => w.instanceId === workpieceId) : null;
    const res = (wpRes?.checkResults || this.evaluation?.checkResults || []).find(r => r.checkId === checkId);
    const inst = instanceId ? res?.instances?.find(i => i.instanceId === instanceId) : null;
    if (inst) {
      const exact = pool.filter(o =>
        o.id === inst.overlayId || o.id === inst.datumOverlayId
        || (o.checkId === checkId && o.instanceId === inst.group && (!inst.subFeature || o.subFeature === inst.subFeature)),
      );
      if (exact.length) return exact;
    }
    if (isWeldCheck(checkId)) {
      const weld = pool.filter(o => o.checkId === 'chk_weld_ring_bright');
      if (weld.length) return weld;
    }
    if (checkId === 'chk_pkg_model_quality') {
      const mdl = pool.filter(o => o.checkId === 'chk_lid_clearance');
      if (mdl.length) return mdl;
    }
    const byCheck = pool.filter(o => o.checkId === checkId);
    return byCheck.length ? byCheck : pool;
  }

  _viewportSize() {
    const rect = this.root.getBoundingClientRect?.() || {width: 0, height: 0};
    return {w: Math.round(rect.width || 720), h: Math.round(rect.height || 480)};
  }

  _toScreen(p) {
    return {
      x: p.x * this.camera.scale + this.camera.tx,
      y: p.y * this.camera.scale + this.camera.ty,
    };
  }

  _toImage(sx, sy) {
    return {
      x: (sx - this.camera.tx) / this.camera.scale,
      y: (sy - this.camera.ty) / this.camera.scale,
    };
  }

  _bindInteractions() {
    this.canvas.addEventListener('wheel', ev => {
      ev.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const factor = ev.deltaY < 0 ? 1.14 : 1 / 1.14;
      const next = Math.max(0.08, Math.min(6, this.camera.scale * factor));
      const ratio = next / this.camera.scale;
      this.camera.tx = sx - (sx - this.camera.tx) * ratio;
      this.camera.ty = sy - (sy - this.camera.ty) * ratio;
      this.camera.scale = next;
      this.render();
    }, {passive: false});

    this.canvas.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      this.drag = {x: ev.clientX, y: ev.clientY, tx: this.camera.tx, ty: this.camera.ty, moved: false};
      this.canvas.setPointerCapture?.(ev.pointerId);
    });
    this.canvas.addEventListener('pointermove', ev => {
      if (!this.drag) return;
      const dx = ev.clientX - this.drag.x, dy = ev.clientY - this.drag.y;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) this.drag.moved = true;
      this.camera.tx = this.drag.tx + dx;
      this.camera.ty = this.drag.ty + dy;
      this.render();
    });
    const end = ev => {
      if (!this.drag) return;
      const wasTap = !this.drag.moved;
      this.drag = null;
      if (wasTap) this._handleTap(ev);
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    this.canvas.addEventListener('dblclick', () => this.fit());
  }

  _handleTap(ev) {
    if (!this.sample || !this.onPick) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const imgPt = this._toImage(sx, sy);
    const tolImg = 22 / Math.max(0.1, this.camera.scale);

    const candidates = (this.sample.overlays || [])
      .filter(o => (o.checkId || (o.workpieceId && o.workpieceId !== 'main')) && o.role !== 'support')
      .sort((a, b) => {
        const rank = r => (r === 'measurement' ? 0 : r === 'geometry' ? 1 : 2);
        return rank(a.role) - rank(b.role);
      });

    let best = null;
    for (const ov of candidates) {
      const pts = pointsOf(ov);
      if (pts.length < 2) continue;
      let d = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const seg = distPointToSegment(imgPt.x, imgPt.y, pts[i], pts[i + 1]);
        if (seg < d) d = seg;
      }
      if (ov.closed && pts.length > 2) {
        const seg = distPointToSegment(imgPt.x, imgPt.y, pts[pts.length - 1], pts[0]);
        if (seg < d) d = seg;
        const b = boundsOf(pts);
        if (b && imgPt.x >= b.minX && imgPt.x <= b.maxX && imgPt.y >= b.minY && imgPt.y <= b.maxY) {
          d = Math.min(d, tolImg * 0.6);
        }
      }
      if (d <= tolImg && (!best || d < best.d)) best = {d, ov};
    }

    if (best) {
      const {ov} = best;
      const wpId = this.evaluation?.frameSummary?.isMultiWorkpiece && ov.workpieceId && ov.workpieceId !== 'main'
        ? ov.workpieceId
        : null;
      const res = ov.checkId ? this.evaluation?.checkResults?.find(r => r.checkId === ov.checkId) : null;
      const inst = res?.instances?.find(i =>
        i.overlayId === ov.id || (i.group === ov.instanceId && (!ov.subFeature || i.subFeature === ov.subFeature)),
      );
      this.onPick(ov.checkId || null, inst?.instanceId || null, wpId);
    }
  }

  render() {
    const ctx = this.canvas.getContext?.('2d');
    if (!ctx) return;
    const {w, h} = this._viewportSize();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#07090d';
    ctx.fillRect(0, 0, w, h);

    if (!this.sample) {
      ctx.fillStyle = '#64748b';
      ctx.font = '14px -apple-system, PingFang SC, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('请导入配方包或选择样图', w / 2, h / 2);
      ctx.restore();
      return;
    }

    const iw = this.image?.naturalWidth || this.sample.width || 1280;
    const ih = this.image?.naturalHeight || this.sample.height || 1024;

    // 1. Draw base image strictly matching overlay pixel coordinate space
    const origin = this._toScreen({x: 0, y: 0});
    const sw = iw * this.camera.scale;
    const sh = ih * this.camera.scale;
    if (this.image) {
      ctx.drawImage(this.image, origin.x, origin.y, sw, sh);
    } else {
      ctx.fillStyle = '#0e131b';
      ctx.fillRect(origin.x, origin.y, sw, sh);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(origin.x, origin.y, sw, sh);
    }

    // 2. Build status lookup from live evaluation (supports both single and multi-workpiece frames)
    const isMultiWp = Boolean(this.evaluation?.frameSummary?.isMultiWorkpiece);
    const wpById = new Map((this.evaluation?.workpieceResults || []).map(w => [w.instanceId, w]));
    const activeWpRes = this.selectedWorkpieceId ? wpById.get(this.selectedWorkpieceId) : null;
    const resByCheck = new Map(((activeWpRes?.checkResults?.length ? activeWpRes.checkResults : this.evaluation?.checkResults) || []).map(r => [r.checkId, r]));
    const hasSelection = Boolean(this.selectedCheckId || this.selectedWorkpieceId);
    const gateFailed = (this.evaluation?.checkResults || []).some(r => r.check.kind === 'gate' && r.status !== 'PASS');
    const selectedRes = this.selectedCheckId ? resByCheck.get(this.selectedCheckId) : null;

    // 3. Draw anchored overlays
    const badges = [];
    const labeledWorkpieces = new Set();
    for (const ov of this.sample.overlays || []) {
      const pts = pointsOf(ov);
      if (pts.length < 2) continue;

      const ovWpId = ov.workpieceId && ov.workpieceId !== 'main' ? ov.workpieceId : null;
      const ovWp = ovWpId ? wpById.get(ovWpId) : null;

      // Resolve effective check result (allow weld sub-checks to light up weld ring contours!)
      let effCheckId = ov.checkId;
      if (isWeldCheck(this.selectedCheckId) && ov.checkId === 'chk_weld_ring_bright') {
        effCheckId = this.selectedCheckId;
      } else if (this.selectedCheckId === 'chk_pkg_model_quality' && ov.checkId === 'chk_lid_clearance') {
        effCheckId = 'chk_pkg_model_quality';
      }

      const wpCheckRes = ovWp?.checkResults?.find(r => r.checkId === effCheckId || r.checkId === ov.checkId);
      const res = wpCheckRes || resByCheck.get(effCheckId) || resByCheck.get(ov.checkId);
      const checkStatus = res?.status || (ovWp ? ovWp.outcome : 'MONITOR');

      // Rule: BLOCKED_UPSTREAM never draws fake measurement geometry!
      if (checkStatus === 'BLOCKED_UPSTREAM') continue;

      const inst = res?.instances?.find(i =>
        i.overlayId === ov.id || i.datumOverlayId === ov.id
        || (i.group === ov.instanceId && (!ov.subFeature || i.subFeature === ov.subFeature)),
      ) || (isWeldCheck(effCheckId) ? res?.worstInstance : null);
      const itemStatus = ovWp && ['EMPTY', 'EXCLUDED', 'FAULT'].includes(ovWp.outcome)
        ? ovWp.outcome
        : (inst?.status || checkStatus);

      const matchesWp = !this.selectedWorkpieceId || ovWpId === this.selectedWorkpieceId;
      const isSelectedCheck = !this.selectedCheckId || effCheckId === this.selectedCheckId;
      const isSelectedInst = !this.selectedInstanceId
        || inst?.instanceId === this.selectedInstanceId
        || ov.instanceId === this.selectedInstanceId
        || (isWeldCheck(effCheckId) && ov.checkId === 'chk_weld_ring_bright')
        || (ov.id === 'lid-model' || ov.id === 'pkg-model');
      const active = matchesWp && isSelectedCheck && isSelectedInst;
      if (this.focusOnly && hasSelection && !active) continue;

      // Monitor mode stays clean for walk-by legibility: skip noisy support dots & fine datum clutter
      if (this.mode === 'monitor') {
        if (ov.role === 'support') continue;
        if (ov.role === 'datum' && itemStatus === 'PASS') continue;
      }

      // Render pixel-support clouds cleanly as subtle dots instead of messy zig-zags
      if (ov.role === 'support') {
        if (!active && hasSelection) continue;
        ctx.save();
        ctx.globalAlpha = active ? 0.45 : 0.22;
        ctx.fillStyle = '#38bdf8';
        const step = Math.max(1, Math.floor(pts.length / 45));
        for (let i = 0; i < pts.length; i += step) {
          const sp = this._toScreen(pts[i]);
          ctx.fillRect(sp.x - 1, sp.y - 1, 2.2, 2.2);
        }
        ctx.restore();
        continue;
      }

      const color = STATE_COLOR[itemStatus] || '#38bdf8';
      const alpha = hasSelection
        ? (active ? 1 : 0.18)
        : (ov.role === 'datum' ? 0.58 : itemStatus === 'NG' || itemStatus === 'NOT_FOUND' ? 1 : 0.8);

      // Special: NOT_FOUND -> draw orange dashed Search ROI around its bounding area!
      if (itemStatus === 'NOT_FOUND' && ov.role !== 'datum') {
        const b = boundsOf(pts);
        if (b) {
          const tl = this._toScreen({x: b.minX - 18, y: b.minY - 18});
          const br = this._toScreen({x: b.maxX + 18, y: b.maxY + 18});
          ctx.save();
          ctx.globalAlpha = Math.max(alpha, 0.8);
          ctx.strokeStyle = '#fb923c';
          ctx.fillStyle = 'rgba(251, 146, 60, 0.08)';
          ctx.lineWidth = active ? 2.2 : 1.6;
          ctx.setLineDash([7, 5]);
          ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
          ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
          ctx.restore();
          if (active || ov.id === 'lid-model' || ov.role === 'measurement') {
            badges.push({
              x: tl.x,
              y: Math.max(12, tl.y - 24),
              text: `△ ${inst?.evidence || '特征未收敛/未检出'}`,
              color: '#fb923c',
              priority: active ? 3 : 2,
            });
          }
        }
        continue;
      }

      // Special: upstream gate failed -> highlight failed gate contour generically (never hardcode 'right')
      if (gateFailed && ov.checkId?.startsWith('gate_')) {
        const b = boundsOf(pts);
        if (b) {
          const tl = this._toScreen({x: b.minX - 14, y: b.minY - 14});
          const br = this._toScreen({x: b.maxX + 14, y: b.maxY + 14});
          ctx.save();
          ctx.strokeStyle = '#f87171';
          ctx.fillStyle = 'rgba(248, 113, 113, 0.12)';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([8, 6]);
          ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
          ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
          ctx.restore();
          const tag = ov.slot?.id || ov.workpieceId || ov.label || '目标';
          badges.push({x: tl.x, y: Math.max(12, tl.y - 26), text: `✕ 定位根因：${tag} 基准异常`, color: '#f87171', priority: 4});
        }
        continue;
      }

      // Special: Linear measurement with tolerance band visualization
      if (ov.role === 'measurement' && res?.check?.displayKind === 'linear' && pts.length === 2) {
        const p0 = this._toScreen(pts[0]);
        const p1 = this._toScreen(pts[1]);
        const tol = res.tolerance;
        const scalePxPerUnit = this.camera.scale / (res.check.scaleFactor || 1);

        // Two-sided tolerance band along the measurement axis
        if ((active || itemStatus === 'NG') && tol?.specEnabled && Number.isFinite(tol.lsl) && Number.isFinite(tol.usl)) {
          const dx = p1.x - p0.x, dy = p1.y - p0.y;
          const len = Math.hypot(dx, dy);
          if (len > 4) {
            const ux = dx / len, uy = dy / len;
            const nx = -uy, ny = ux;
            const bandHalf = active ? 10 : 6;
            const dMin = tol.lsl * scalePxPerUnit;
            const dMax = tol.usl * scalePxPerUnit;
            const a1 = {x: p0.x + ux * dMin, y: p0.y + uy * dMin};
            const a2 = {x: p0.x + ux * dMax, y: p0.y + uy * dMax};
            ctx.save();
            ctx.globalAlpha = active ? 0.34 : 0.22;
            ctx.fillStyle = '#34d399';
            ctx.beginPath();
            ctx.moveTo(a1.x + nx * bandHalf, a1.y + ny * bandHalf);
            ctx.lineTo(a2.x + nx * bandHalf, a2.y + ny * bandHalf);
            ctx.lineTo(a2.x - nx * bandHalf, a2.y - ny * bandHalf);
            ctx.lineTo(a1.x - nx * bandHalf, a1.y - ny * bandHalf);
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = active ? 0.9 : 0.6;
            ctx.strokeStyle = '#34d399';
            ctx.lineWidth = 1.4;
            for (const endPt of [a1, a2]) {
              ctx.beginPath();
              ctx.moveTo(endPt.x + nx * (bandHalf + 3), endPt.y + ny * (bandHalf + 3));
              ctx.lineTo(endPt.x - nx * (bandHalf + 3), endPt.y - ny * (bandHalf + 3));
              ctx.stroke();
            }
            if (len > dMax) {
              ctx.strokeStyle = '#f87171';
              ctx.lineWidth = 3.5;
              ctx.beginPath();
              ctx.moveTo(a2.x, a2.y);
              ctx.lineTo(p1.x, p1.y);
              ctx.stroke();
            } else if (len < dMin) {
              ctx.strokeStyle = '#f87171';
              ctx.lineWidth = 3.5;
              ctx.beginPath();
              ctx.moveTo(p1.x, p1.y);
              ctx.lineTo(a1.x, a1.y);
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        // Draw primary measurement line + end caps
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = active ? 3.0 : (itemStatus === 'NG' ? 2.5 : 1.7);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.fillStyle = color;
        for (const pt of [p0, p1]) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, active ? 3.8 : 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        if ((active || itemStatus === 'NG') && inst && Number.isFinite(inst.value)) {
          const midX = (p0.x + p1.x) / 2;
          const midY = (p0.y + p1.y) / 2;
          const prefix = SIDE_SHORT[ov.instanceId] ? `${SIDE_SHORT[ov.instanceId]} ` : '';
          const deltaStr = inst.delta ? (inst.delta > 0 ? ` +${inst.delta}↑` : ` ${inst.delta}↓`) : '';
          badges.push({
            x: midX + 8,
            y: midY - 12,
            text: `${prefix}${inst.value} ${res.check.unit}${deltaStr}`,
            color,
            priority: active ? 3 : 2,
          });
        }
        continue;
      }

      // Standard contour / datum / scalar feature drawing
      const sPts = pts.map(p => this._toScreen(p));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ov.role === 'datum' && !active ? '#94a3b8' : color;
      ctx.lineWidth = active ? 2.8 : (ov.role === 'datum' ? 1.4 : 1.9);
      if (ov.role === 'datum' || itemStatus === 'EMPTY' || itemStatus === 'EXCLUDED') ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(sPts[0].x, sPts[0].y);
      for (let i = 1; i < sPts.length; i++) ctx.lineTo(sPts[i].x, sPts[i].y);
      if ((ov.closed || ov.type === 'roi') && sPts.length > 2) ctx.closePath();
      if (itemStatus === 'EXCLUDED' || (isMultiWp && ovWp && active && ov.type === 'roi')) {
        ctx.fillStyle = itemStatus === 'EXCLUDED' ? 'rgba(167, 139, 250, 0.14)' : 'rgba(56, 189, 248, 0.10)';
        ctx.fill();
      }
      ctx.stroke();
      ctx.restore();

      // Optional pure-geometric pose vector (only drawn when explicitly present on instance!)
      const pose = ov.pose || ovWp?.pose;
      if (pose && pose.unit === 'px' && Number.isFinite(pose.x) && Number.isFinite(pose.y) && (active || !hasSelection)) {
        const cp = this._toScreen({x: pose.x, y: pose.y});
        ctx.save();
        ctx.globalAlpha = active ? 0.95 : 0.72;
        ctx.strokeStyle = color;
        ctx.lineWidth = active ? 2.2 : 1.5;
        ctx.beginPath();
        ctx.moveTo(cp.x - 6, cp.y);
        ctx.lineTo(cp.x + 6, cp.y);
        ctx.moveTo(cp.x, cp.y - 6);
        ctx.lineTo(cp.x, cp.y + 6);
        ctx.stroke();
        if (Number.isFinite(pose.thetaDeg)) {
          const rad = (pose.thetaDeg * Math.PI) / 180;
          const len = active ? 22 : 15;
          const tx = cp.x + Math.cos(rad) * len;
          const ty = cp.y + Math.sin(rad) * len;
          ctx.beginPath();
          ctx.moveTo(cp.x, cp.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Multi-workpiece compact slot/instance chip (NG / FAULT / EXCLUDED or actively selected workpiece)
      if (isMultiWp && ovWp && !labeledWorkpieces.has(ovWp.instanceId)
        && (active || ['NG', 'FAULT', 'EXCLUDED'].includes(ovWp.outcome))) {
        const b = boundsOf(sPts);
        if (b) {
          labeledWorkpieces.add(ovWp.instanceId);
          const tag = ovWp.slot?.id || ovWp.instanceId;
          const suffix = ovWp.outcome === 'EXCLUDED'
            ? ` · ${ovWp.conditionReason || '排除'}`
            : ovWp.outcome === 'EMPTY'
              ? ' · 空'
              : ` · ${ovWp.outcome}`;
          badges.push({
            x: b.minX,
            y: Math.max(10, b.minY - 22),
            text: `${tag}${suffix}`,
            color,
            priority: active ? 5 : (ovWp.outcome === 'NG' || ovWp.outcome === 'FAULT' ? 3 : 1),
          });
        }
      }

      // Scalar feature value badge (contour + crisp pill)
      if (ov.role === 'geometry' && res?.check?.displayKind === 'scalar' && (active || itemStatus === 'NG')) {
        const b = boundsOf(sPts);
        if (b && inst && Number.isFinite(inst.value)) {
          const arrow = inst.delta ? (inst.delta > 0 ? ` ↑+${inst.delta}` : ` ↓${inst.delta}`) : '';
          const limitNote = res.tolerance?.specEnabled && Number.isFinite(res.tolerance.lsl) && !Number.isFinite(res.tolerance.usl)
            ? ` (下限 ${res.tolerance.lsl})`
            : '';
          const shortTitle = isWeldCheck(res.checkId)
            ? (res.checkId === 'chk_weld_contrast' ? '对比差 ΔI' : res.checkId === 'chk_weld_side_bright' ? `${SIDE_SHORT[inst.group] || '最弱边'}亮带` : '焊缝亮带')
            : 'R';
          badges.push({
            x: isWeldCheck(res.checkId) ? b.minX + 8 : b.maxX + 6,
            y: isWeldCheck(res.checkId) ? Math.max(12, b.minY - 26) : b.minY,
            text: `${shortTitle} ${inst.value} ${res.check.unit}${limitNote}${arrow}`,
            color,
            priority: active ? 4 : 2,
          });

          // For 4-side weld bright check, also place crisp per-side pills around the 4 sides of the weld ring!
          if (active && res.checkId === 'chk_weld_side_bright') {
            const sideAnchors = {
              top: {x: b.cx - 46, y: Math.max(10, b.minY - 24)},
              bottom: {x: b.cx - 46, y: b.maxY + 6},
              left: {x: Math.max(8, b.minX - 88), y: b.cy - 11},
              right: {x: b.maxX + 8, y: b.cy - 11},
            };
            for (const sInst of res.instances) {
              const pos = sideAnchors[sInst.group];
              if (!pos || !Number.isFinite(sInst.value)) continue;
              const sCol = STATE_COLOR[sInst.status] || '#38bdf8';
              const sDelta = sInst.delta ? ` ${sInst.delta}↓` : '';
              badges.push({
                x: pos.x,
                y: pos.y,
                text: `${SIDE_SHORT[sInst.group]} ${sInst.value}%${sDelta}`,
                color: sCol,
                priority: 3,
              });
            }
          }
        }
      }
    }

    // If a check with NO direct overlays (e.g. gate_shared_preprocess) is selected, show top-left summary pill
    if (selectedRes && selectedRes.check.kind === 'gate' && selectedRes.worstInstance) {
      const col = STATE_COLOR[selectedRes.status] || '#34d399';
      badges.push({
        x: 14,
        y: 14,
        text: `${selectedRes.check.title} · ${selectedRes.summaryText}`,
        color: col,
        priority: 4,
      });
    }

    // 4. Paint crisp non-overlapping pills on top (setup mode only; monitor mode keeps camera view spotless)
    if (this.mode !== 'monitor') {
      badges.sort((a, b) => b.priority - a.priority);
      for (const b of badges.slice(0, 14)) {
        this._paintPill(ctx, b.text, b.x, b.y, b.color);
      }
    }

    ctx.restore();
  }

  _paintPill(ctx, text, x, y, color) {
    ctx.save();
    ctx.font = '600 11.5px "JetBrains Mono", "PingFang SC", monospace';
    const tw = ctx.measureText(text).width;
    const padX = 8;
    const ph = 22;
    const pw = tw + padX * 2;
    const vw = this.canvas.width / Math.min(2, globalThis.devicePixelRatio || 1);
    const vh = this.canvas.height / Math.min(2, globalThis.devicePixelRatio || 1);
    const rx = Math.max(6, Math.min(vw - pw - 6, x));
    const ry = Math.max(6, Math.min(vh - ph - 6, y));
    ctx.fillStyle = 'rgba(9, 12, 18, 0.92)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect?.(rx, ry, pw, ph, 5) ?? ctx.rect(rx, ry, pw, ph);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, rx + padX, ry + ph / 2);
    ctx.restore();
  }

  destroy() {
    this._ro?.disconnect();
  }
}
