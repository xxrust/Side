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

import {resultGeometryPoints} from '../result-geometry.js';
import {checkMeasurementEvidence, measurementDefinitionValid, measurementOverlays} from '../measurement-evidence.js';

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
  return resultGeometryPoints(overlay?.geometry);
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
    this.baselineOverlays = null;
    this.thresholdPreview = null; // {threshold: number, label: string, enabled: boolean} | null
    this.overrideImageUrl = null;
    this.overrideImage = null;
    this._grayCache = null;

    this.image = null;
    this.imageUrl = null;
    this.camera = {scale: 1, tx: 0, ty: 0};
    this._cameraMode = 'fit'; // 'fit' | 'focus' | 'manual'
    this._pendingViewportSync = false;
    this._lastViewport = {w: 0, h: 0};
    this.drag = null;

    this._bindInteractions();
    if (typeof ResizeObserver === 'function') {
      this._ro = new ResizeObserver(() => this.render());
      this._ro.observe(this.root);
    }
  }

  setData({
    sample,
    evaluation,
    selectedWorkpieceId = null,
    selectedCheckId = null,
    selectedInstanceId = null,
    baselineOverlays = null,
    thresholdPreview = null,
    overrideImageUrl = null,
    autoFocus = false,
  }) {
    const sampleChanged = this.sample?.id !== sample?.id || this.imageUrl !== sample?.imageUrl;
    const overrideChanged = this.overrideImageUrl !== (overrideImageUrl || null);
    this.sample = sample || null;
    this.evaluation = evaluation || null;
    this.selectedWorkpieceId = selectedWorkpieceId;
    this.selectedCheckId = selectedCheckId;
    this.selectedInstanceId = selectedInstanceId;
    this.baselineOverlays = Array.isArray(baselineOverlays) && baselineOverlays.length ? baselineOverlays : null;
    this.thresholdPreview = thresholdPreview || null;
    this.overrideImageUrl = overrideImageUrl || null;

    if (overrideChanged) {
      this.overrideImage = null;
      if (this.overrideImageUrl && typeof Image === 'function') {
        const oimg = new Image();
        const targetUrl = this.overrideImageUrl;
        oimg.onload = () => {
          if (this.overrideImageUrl !== targetUrl) return;
          this.overrideImage = oimg;
          this.render();
        };
        oimg.src = targetUrl;
      }
    }

    if (sampleChanged) {
      this.imageUrl = sample?.imageUrl || null;
      this.image = null;
      this._grayCache = null;
      if (this.imageUrl && typeof Image === 'function') {
        const img = new Image();
        img.onload = () => {
          if (this.imageUrl !== sample?.imageUrl) return;
          this.image = img;
          this._grayCache = null;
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

  fit({fromViewportSync = false} = {}) {
    const measured = this._measuredViewportSize();
    const hasRealSize = measured.w > 0 && measured.h > 0;
    const {w, h} = hasRealSize ? measured : this._viewportSize();
    const iw = this.image?.naturalWidth || this.sample?.width || 1280;
    const ih = this.image?.naturalHeight || this.sample?.height || 1024;
    if (w <= 0 || h <= 0) return;
    this._cameraMode = 'fit';
    this._pendingViewportSync = !hasRealSize;
    if (hasRealSize) this._lastViewport = measured;
    const pad = 20;
    const scale = Math.min((w - pad * 2) / iw, (h - pad * 2) / ih);
    this.camera.scale = Math.max(0.05, scale);
    this.camera.tx = (w - iw * this.camera.scale) / 2;
    this.camera.ty = (h - ih * this.camera.scale) / 2;
    if (!fromViewportSync) this.render();
  }

  zoomBy(factor) {
    const {w, h} = this._viewportSize();
    const cx = w / 2, cy = h / 2;
    const next = Math.max(0.08, Math.min(6, this.camera.scale * factor));
    const ratio = next / this.camera.scale;
    this.camera.tx = cx - (cx - this.camera.tx) * ratio;
    this.camera.ty = cy - (cy - this.camera.ty) * ratio;
    this.camera.scale = next;
    this._cameraMode = 'manual';
    this._pendingViewportSync = false;
    this.render();
  }

  focusSelection({fromViewportSync = false} = {}) {
    if (!this.sample || (!this.selectedCheckId && !this.selectedWorkpieceId)) { this.fit({fromViewportSync}); return; }
    const matching = this._matchingOverlays(this.selectedCheckId, this.selectedInstanceId, this.selectedWorkpieceId);
    const allPts = matching.flatMap(pointsOf);
    const box = boundsOf(allPts);
    if (!box) { this.fit({fromViewportSync}); return; }
    const measured = this._measuredViewportSize();
    const hasRealSize = measured.w > 0 && measured.h > 0;
    const {w, h} = hasRealSize ? measured : this._viewportSize();
    if (w <= 0 || h <= 0) return;
    this._cameraMode = 'focus';
    this._pendingViewportSync = !hasRealSize;
    if (hasRealSize) this._lastViewport = measured;
    const padX = Math.max(90, box.w * 0.4);
    const padY = Math.max(90, box.h * 0.4);
    const targetW = Math.max(220, box.w + padX * 2);
    const targetH = Math.max(200, box.h + padY * 2);
    const scale = Math.min(w / targetW, h / targetH, 3.2);
    this.camera.scale = Math.max(0.15, scale);
    this.camera.tx = w / 2 - box.cx * this.camera.scale;
    this.camera.ty = h / 2 - box.cy * this.camera.scale;
    if (!fromViewportSync) this.render();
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
    if (this.mode === 'setup' && res && measurementDefinitionValid(res.check)) {
      const evidence = checkMeasurementEvidence(this.sample, res.check, inst || res.worstInstance);
      return evidence ? measurementOverlays(evidence) : [];
    }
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

  _measuredViewportSize() {
    const rect = this.root.getBoundingClientRect?.() || {width: 0, height: 0};
    return {w: Math.round(rect.width || 0), h: Math.round(rect.height || 0)};
  }

  _viewportSize() {
    const measured = this._measuredViewportSize();
    return {w: measured.w || 720, h: measured.h || 480};
  }

  _syncCameraToViewport() {
    const measured = this._measuredViewportSize();
    if (measured.w <= 0 || measured.h <= 0) return false;
    const sizeChanged = measured.w !== this._lastViewport.w || measured.h !== this._lastViewport.h;
    if (!this._pendingViewportSync && !sizeChanged) return false;
    this._lastViewport = measured;
    if (this._pendingViewportSync || this._cameraMode === 'fit') {
      this._pendingViewportSync = false;
      if (this._cameraMode === 'focus' && (this.selectedCheckId || this.selectedWorkpieceId)) {
        this.focusSelection({fromViewportSync: true});
      } else {
        this.fit({fromViewportSync: true});
      }
      return true;
    }
    if (this._cameraMode === 'focus' && sizeChanged) {
      this.focusSelection({fromViewportSync: true});
      return true;
    }
    return false;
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
      this._cameraMode = 'manual';
      this._pendingViewportSync = false;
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
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        this.drag.moved = true;
        this._cameraMode = 'manual';
        this._pendingViewportSync = false;
      }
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

  _ensureGrayCache() {
    if (!this.image || !this.image.naturalWidth || !this.image.naturalHeight) return null;
    if (this._grayCache && this._grayCache.imageUrl === this.imageUrl) return this._grayCache;
    if (typeof document === 'undefined') return null;
    const nw = this.image.naturalWidth;
    const nh = this.image.naturalHeight;
    const scale = Math.min(1, 1024 / Math.max(nw, nh));
    const cw = Math.max(1, Math.round(nw * scale));
    const ch = Math.max(1, Math.round(nh * scale));
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = cw;
    srcCanvas.height = ch;
    const srcCtx = srcCanvas.getContext?.('2d', {willReadFrequently: true});
    if (!srcCtx) return null;
    try {
      srcCtx.drawImage(this.image, 0, 0, cw, ch);
      const rgba = srcCtx.getImageData(0, 0, cw, ch).data;
      const gray = new Uint8Array(cw * ch);
      for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
        // Rec.601 luminance matching OpenCV cv2.cvtColor(..., COLOR_BGR2GRAY)
        gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
      }
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = cw;
      maskCanvas.height = ch;
      const maskCtx = maskCanvas.getContext?.('2d');
      if (!maskCtx) return null;
      const imgData = maskCtx.createImageData(cw, ch);
      this._grayCache = {imageUrl: this.imageUrl, w: cw, h: ch, gray, maskCanvas, maskCtx, imgData, lastThreshold: null};
      return this._grayCache;
    } catch {
      return null;
    }
  }

  _drawThresholdMask(ctx, origin, sw, sh, iw, ih, isMultiWp) {
    if (this.mode !== 'setup' || !this.thresholdPreview?.enabled) return;
    const thr = Number(this.thresholdPreview.threshold);
    if (!Number.isFinite(thr)) return;
    const cache = this._ensureGrayCache();
    if (!cache) return;
    if (cache.lastThreshold !== thr) {
      const {w, h, gray, imgData, maskCtx} = cache;
      const out = imgData.data;
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const idx = row + x;
          const p = idx * 4;
          if (gray[idx] > thr) {
            const isEdge = x === 0 || y === 0 || x === w - 1 || y === h - 1
              || gray[idx - 1] <= thr || gray[idx + 1] <= thr
              || gray[idx - w] <= thr || gray[idx + w] <= thr;
            if (isEdge) {
              out[p] = 125; out[p + 1] = 211; out[p + 2] = 252; out[p + 3] = 235;
            } else {
              out[p] = 56; out[p + 1] = 189; out[p + 2] = 248; out[p + 3] = 74;
            }
          } else {
            out[p + 3] = 0;
          }
        }
      }
      maskCtx.putImageData(imgData, 0, 0);
      cache.lastThreshold = thr;
    }

    ctx.save();
    // Scope the pixel mask to the designated Template Workpiece ROI (plus generous padding) on multi-workpiece frames
    if (isMultiWp && this.selectedWorkpieceId) {
      const refPool = this.baselineOverlays || this.sample?.overlays || [];
      const wpPts = refPool
        .filter(o => (o.workpieceId || o.instanceId) === this.selectedWorkpieceId && o.role !== 'support')
        .flatMap(pointsOf);
      const box = boundsOf(wpPts);
      if (box) {
        const pad = Math.max(64, Math.max(box.w, box.h) * 0.25);
        const tl = this._toScreen({x: Math.max(0, box.minX - pad), y: Math.max(0, box.minY - pad)});
        const br = this._toScreen({x: Math.min(iw, box.maxX + pad), y: Math.min(ih, box.maxY + pad)});
        ctx.beginPath();
        ctx.rect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
        ctx.clip();
      }
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(cache.maskCanvas, origin.x, origin.y, sw, sh);
    ctx.restore();
  }

  _drawBaselineGhosts(ctx, isMultiWp) {
    if (this.mode !== 'setup' || !this.baselineOverlays?.length) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.48)';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 4]);
    for (const ov of this.baselineOverlays) {
      if (ov.role === 'support') continue;
      if (isMultiWp && this.selectedWorkpieceId && (ov.workpieceId || ov.instanceId) !== this.selectedWorkpieceId) continue;
      const pts = pointsOf(ov);
      if (pts.length < 2) continue;
      const sPts = pts.map(p => this._toScreen(p));
      ctx.beginPath();
      ctx.moveTo(sPts[0].x, sPts[0].y);
      for (let i = 1; i < sPts.length; i++) ctx.lineTo(sPts[i].x, sPts[i].y);
      if ((ov.closed || ov.type === 'roi') && sPts.length > 2) ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  render() {
    this._syncCameraToViewport();
    const ctx = this.canvas.getContext?.('2d');
    if (!ctx) return;
    const {w, h} = this._viewportSize();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    ctx.save();
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._paintFrame(ctx, w, h);
    } finally {
      ctx.restore();
    }
  }

  _paintFrame(ctx, w, h) {
    ctx.fillStyle = '#07090d';
    ctx.fillRect(0, 0, w, h);

    if (!this.sample) {
      ctx.fillStyle = '#64748b';
      ctx.font = '14px -apple-system, PingFang SC, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('请导入配方包或选择样图', w / 2, h / 2);
      return;
    }

    const iw = this.image?.naturalWidth || this.sample.width || 1280;
    const ih = this.image?.naturalHeight || this.sample.height || 1024;

    // 1. Draw base image (or live operator raster preview when toggled) strictly matching overlay pixel space
    const origin = this._toScreen({x: 0, y: 0});
    const sw = iw * this.camera.scale;
    const sh = ih * this.camera.scale;
    const displayImg = this.overrideImage || this.image;
    if (displayImg) {
      ctx.drawImage(displayImg, origin.x, origin.y, sw, sh);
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

    // 2B. Real-pixel grayscale threshold preview mask (60fps while tuning gray-threshold params)
    //     + Amber dashed baseline contour ghost when live recompute moved geometry!
    this._drawThresholdMask(ctx, origin, sw, sh, iw, ih, isMultiWp);
    this._drawBaselineGhosts(ctx, isMultiWp);

    // Prepare verified measurement evidence for the selected check WITHOUT short-circuiting
    // context contours, sibling workpiece tap frames, tolerance bands, or value badges!
    const selectedMeasurementDef = this.mode === 'setup' && selectedRes && measurementDefinitionValid(selectedRes.check);
    const verifiedMeasurements = [];
    if (selectedMeasurementDef) {
      for (const inst of selectedRes.instances || []) {
        const ev = checkMeasurementEvidence(this.sample, selectedRes.check, inst);
        if (ev) {
          verifiedMeasurements.push({
            inst,
            evidence: ev,
            isTarget: !this.selectedInstanceId || inst.instanceId === this.selectedInstanceId,
          });
        }
      }
    }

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
      // Avoid double-drawing the exact selected check's raw overlay when verified measurement
      // evidence will render its authoritative circle/radius/normal + tolerance band below.
      if (selectedMeasurementDef && matchesWp && isSelectedCheck && verifiedMeasurements.length > 0) continue;
      const isSelectedInst = !this.selectedInstanceId
        || inst?.instanceId === this.selectedInstanceId
        || ov.instanceId === this.selectedInstanceId
        || (isWeldCheck(effCheckId) && ov.checkId === 'chk_weld_ring_bright')
        || (ov.id === 'lid-model' || ov.id === 'pkg-model');
      const active = matchesWp && isSelectedCheck && isSelectedInst;
      if (this.focusOnly && hasSelection && !active) continue;

      // In Setup single-template mode on multi-workpiece frames: keep non-template workpieces
      // as quiet faint outer contours only (so the engineer can tap another workpiece to switch template,
      // while all measurements/bands/badges focus cleanly on the ONE designated template workpiece!).
      if (this.mode === 'setup' && isMultiWp && this.selectedWorkpieceId && !matchesWp) {
        const isOuterFrame = ov.type === 'roi' || ov.id.endsWith('_rim') || ov.checkId?.startsWith('gate_');
        if (!isOuterFrame) continue;
        const sPts = pts.map(p => this._toScreen(p));
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.strokeStyle = STATE_COLOR[ovWp?.outcome || 'MONITOR'] || '#64748b';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(sPts[0].x, sPts[0].y);
        for (let i = 1; i < sPts.length; i++) ctx.lineTo(sPts[i].x, sPts[i].y);
        if ((ov.closed || ov.type === 'roi') && sPts.length > 2) ctx.closePath();
        ctx.stroke();
        ctx.restore();
        continue;
      }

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
        ? (active ? 1 : (matchesWp ? 0.52 : 0.18))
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

    // 3B. Paint verified measurement evidence (equivalent circle + radius R + source contour,
    //     or normal segment + datum edge + tolerance band + value badge) ON TOP of context overlays.
    if (selectedMeasurementDef) {
      const tol = selectedRes.tolerance;
      const scalePxPerUnit = this.camera.scale / (selectedRes.check.scaleFactor || 1);
      for (const {inst, evidence, isTarget} of verifiedMeasurements) {
        const col = STATE_COLOR[inst.status] || '#38bdf8';
        const alpha = isTarget ? 1 : 0.55;
        const deltaStr = inst.delta ? (inst.delta > 0 ? ` +${inst.delta}↑` : ` ${inst.delta}↓`) : '';
        for (const item of measurementOverlays(evidence)) {
          if (item.type === 'line' && item.role === 'measurement' && selectedRes.check.displayKind === 'linear' && item.points.length === 2) {
            const p0 = this._toScreen(item.points[0]);
            const p1 = this._toScreen(item.points[1]);
            if ((isTarget || inst.status === 'NG') && tol?.specEnabled && Number.isFinite(tol.lsl) && Number.isFinite(tol.usl)) {
              const dx = p1.x - p0.x, dy = p1.y - p0.y;
              const len = Math.hypot(dx, dy);
              if (len > 4) {
                const ux = dx / len, uy = dy / len;
                const nx = -uy, ny = ux;
                const bandHalf = isTarget ? 10 : 6;
                const dMin = tol.lsl * scalePxPerUnit;
                const dMax = tol.usl * scalePxPerUnit;
                const a1 = {x: p0.x + ux * dMin, y: p0.y + uy * dMin};
                const a2 = {x: p0.x + ux * dMax, y: p0.y + uy * dMax};
                ctx.save();
                ctx.globalAlpha = isTarget ? 0.34 : 0.2;
                ctx.fillStyle = '#34d399';
                ctx.beginPath();
                ctx.moveTo(a1.x + nx * bandHalf, a1.y + ny * bandHalf);
                ctx.lineTo(a2.x + nx * bandHalf, a2.y + ny * bandHalf);
                ctx.lineTo(a2.x - nx * bandHalf, a2.y - ny * bandHalf);
                ctx.lineTo(a1.x - nx * bandHalf, a1.y - ny * bandHalf);
                ctx.closePath();
                ctx.fill();
                ctx.globalAlpha = isTarget ? 0.9 : 0.55;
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
                  ctx.beginPath(); ctx.moveTo(a2.x, a2.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
                } else if (len < dMin) {
                  ctx.strokeStyle = '#f87171';
                  ctx.lineWidth = 3.5;
                  ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(a1.x, a1.y); ctx.stroke();
                }
                ctx.restore();
              }
            }
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.strokeStyle = col;
            ctx.lineWidth = isTarget ? 3.0 : 1.9;
            ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
            ctx.fillStyle = col;
            for (const pt of [p0, p1]) {
              ctx.beginPath(); ctx.arc(pt.x, pt.y, isTarget ? 3.8 : 2.5, 0, Math.PI * 2); ctx.fill();
            }
            ctx.restore();
            if ((isTarget || inst.status === 'NG') && Number.isFinite(inst.value)) {
              badges.push({
                x: (p0.x + p1.x) / 2 + 8,
                y: (p0.y + p1.y) / 2 - 12,
                text: `${inst.targetId || inst.label || ''} ${inst.value} ${selectedRes.check.unit}${deltaStr}`.trim(),
                color: col,
                priority: isTarget ? 4 : 2,
              });
            }
            continue;
          }

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = item.role === 'source' ? '#f59e0b' : col;
          ctx.lineWidth = item.role === 'source' ? 1.8 : (isTarget ? 2.6 : 1.8);
          if (item.role === 'source') ctx.setLineDash([5, 4]);
          ctx.beginPath();
          if (item.type === 'circle') {
            const center = this._toScreen(item.geometry.center);
            const rPx = item.geometry.radius * this.camera.scale;
            ctx.arc(center.x, center.y, rPx, 0, Math.PI * 2);
            ctx.stroke();
            // Center crosshair marker
            ctx.setLineDash([]);
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(center.x - 5, center.y); ctx.lineTo(center.x + 5, center.y);
            ctx.moveTo(center.x, center.y - 5); ctx.lineTo(center.x, center.y + 5);
            ctx.stroke();
            if ((isTarget || inst.status === 'NG') && Number.isFinite(inst.value)) {
              badges.push({
                x: center.x + rPx + 8,
                y: center.y - 12,
                text: `${inst.targetId || ''} R ${inst.value} ${selectedRes.check.unit}${deltaStr}`.trim(),
                color: col,
                priority: isTarget ? 4 : 2,
              });
            }
          } else {
            const [first, ...rest] = item.points.map(p => this._toScreen(p));
            ctx.moveTo(first.x, first.y);
            for (const p of rest) ctx.lineTo(p.x, p.y);
            if (item.closed) ctx.closePath();
            ctx.stroke();
            if (item.role === 'radius' && rest.length) {
              const midX = (first.x + rest[0].x) / 2;
              const midY = (first.y + rest[0].y) / 2;
              ctx.fillStyle = col;
              ctx.font = '700 11.5px "JetBrains Mono", ui-monospace, monospace';
              ctx.fillText('R', midX - 4, midY - 5);
            }
          }
          ctx.restore();
        }
      }
      if (!verifiedMeasurements.length && !['NOT_FOUND', 'BLOCKED_UPSTREAM', 'FAULT'].includes(selectedRes.status)) {
        badges.push({
          x: 14,
          y: 52,
          text: `⚠ ${selectedRes.check.title} · 当前样本暂无实测标线`,
          color: '#fb923c',
          priority: 5,
        });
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
