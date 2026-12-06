import {rectCorners} from './mark-geometry.js';

/**
 * AgentCV v2 Deterministic Co-Annotation & Presentation Router.
 *
 * Core invariant:
 *   Store (evidence) !== Present (viewport layout) !== Steal Focus (keyboard).
 *
 * Non-destructive 5-layer stack (paint order: L0 -> L4 -> L3 -> L2 -> L1):
 *   L0: Immutable base raster
 *   L1: Human ground-truth marks (human-exclusive writes, monotonic #1, #2...)
 *   L2: Agent turn vector overlays (immutable per turn, a1, a2..., turn-scoped)
 *   L3: Deterministic algorithm vector_overlay (cv-runtime.py)
 *   L4: Derived raster/mask/heatmap/edge/warp
 */

export const LAYER_KIND = Object.freeze({
  L0: 'L0',
  L1: 'L1',
  L2: 'L2',
  L3: 'L3',
  L4: 'L4',
});

export const BLEND_SEMANTIC_TYPES = new Set(['binary-mask', 'labels', 'heatmap']);

export function sameImageRef(a, b) {
  if (!a || !b) return false;
  return (
    String(a.assetId || '') === String(b.assetId || '') &&
    String(a.revision || '') === String(b.revision || '') &&
    Number(a.frame ?? 0) === Number(b.frame ?? 0) &&
    String(a.cameraId || 'default') === String(b.cameraId || 'default')
  );
}

export function distinctSubjects(bundle) {
  const out = [];
  const raw = [bundle?.base, ...(Array.isArray(bundle?.subjects) ? bundle.subjects : [])].filter(Boolean);
  for (const item of raw) {
    if (!out.some(existing => sameImageRef(existing, item))) out.push(item);
  }
  return out;
}

/**
 * Verified common pixel grid predicate:
 * Requires equal dimensions, equal orientation, equal pixel-edge convention,
 * and an explicit provenance-verified identity mapping from output centers to source centers.
 * Rejects same-sized uncertified warps or crops from another origin.
 */
export function isCommonGrid(base, raster) {
  if (!base || !raster) return false;
  if (Number(base.width) <= 0 || Number(base.height) <= 0) return false;
  if (Number(raster.width) !== Number(base.width) || Number(raster.height) !== Number(base.height)) return false;
  if ((raster.orientation || 'normal') !== (base.orientation || 'normal')) return false;
  if ((raster.pixelConvention || 'edge') !== (base.pixelConvention || 'edge')) return false;
  const reg = raster.registration;
  if (!reg || reg.verified !== true) return false;
  return reg.kind === 'identity' && Number(reg.offsetX ?? 0) === 0 && Number(reg.offsetY ?? 0) === 0;
}

/**
 * Split camera synchronization predicate:
 * Permits synchronized pan/zoom ONLY for certified invertible similarity transforms
 * (translation + optional rotation/reflection + uniform scale > 0).
 */
export function canSyncSplitCameras(registration) {
  if (!registration || registration.verified !== true) return false;
  if (registration.kind === 'identity') return true;
  if (registration.kind === 'similarity') {
    const scale = Number(registration.scale ?? 1);
    return Number.isFinite(scale) && scale > 0;
  }
  return false;
}

export function isValidGeometry(geom) {
  if (!geom || typeof geom !== 'object') return false;
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const pt = p => p && finite(p.x) && finite(p.y);
  switch (geom.kind) {
    case 'point':
      return pt(geom.p);
    case 'circle':
      return pt(geom.center) && finite(geom.r) && geom.r > 0;
    case 'arrow':
    case 'line':
    case 'measure':
      return Array.isArray(geom.ends) && geom.ends.length === 2 && pt(geom.ends[0]) && pt(geom.ends[1]) &&
        (geom.ends[0].x !== geom.ends[1].x || geom.ends[0].y !== geom.ends[1].y);
    case 'rect':
      return (geom.angleDeg === undefined || finite(geom.angleDeg)) && pt(geom.min) && pt(geom.max) && geom.max.x > geom.min.x && geom.max.y > geom.min.y;
    case 'polyline': {
      if (!Array.isArray(geom.vertices) || geom.vertices.length < 2) return false;
      const vertices = Array.from(geom.vertices);
      const first = vertices[0];
      return vertices.every(pt) && vertices.some(p => p.x !== first.x || p.y !== first.y);
    }
    case 'polygon':
      return Array.isArray(geom.vertices) && geom.vertices.length >= 3 && Array.from(geom.vertices).every(pt);
    default:
      return false;
  }
}

export function computeBounds(shapes = []) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const push = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const s of shapes) {
    const g = s?.geometry || s;
    if (!g) continue;
    if (g.kind === 'point' && g.p) {
      push(g.p.x, g.p.y);
      push(g.p.x + 1, g.p.y + 1);
    } else if (g.kind === 'circle' && isValidGeometry(g)) {
      push(g.center.x - g.r, g.center.y - g.r);
      push(g.center.x + g.r, g.center.y + g.r);
    } else if ((g.kind === 'arrow' || g.kind === 'line' || g.kind === 'measure') && Array.isArray(g.ends)) {
      push(g.ends[0]?.x, g.ends[0]?.y);
      push(g.ends[1]?.x, g.ends[1]?.y);
    } else if (g.kind === 'rect' && g.min && g.max) {
      for (const p of rectCorners(g)) push(p.x, p.y);
    } else if ((g.kind === 'polygon' || g.kind === 'polyline') && Array.isArray(g.vertices)) {
      for (const v of g.vertices) push(v?.x, v?.y);
    }
  }
  if (!Number.isFinite(minX)) return null;
  if (maxX <= minX) maxX = minX + 1;
  if (maxY <= minY) maxY = minY + 1;
  return {minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2};
}

/**
 * Compute accessory affordance for IN_PLACE automatic presentation:
 * - Never jerks camera on async delivery.
 * - If B is completely inside V and projected longest side <= 48 CSS px -> 160x160 PiP Loupe
 *   placed in the corner farthest from target center (ties: TR, TL, BR, BL), suppressed if pane < 240x240.
 * - If B is partly or wholly outside V -> directional edge LOCATOR chip with "聚焦".
 * - Otherwise NONE (paint in place at exact coordinates).
 */
export function computeFocusAccessory({targetBounds, visibleSourceRect, cameraScale = 1, paneWidth = 800, paneHeight = 600}) {
  if (!targetBounds || !visibleSourceRect) return {kind: 'NONE'};
  const fullyInside =
    targetBounds.minX >= visibleSourceRect.minX &&
    targetBounds.minY >= visibleSourceRect.minY &&
    targetBounds.maxX <= visibleSourceRect.maxX &&
    targetBounds.maxY <= visibleSourceRect.maxY;

  if (!fullyInside) {
    const vcx = (visibleSourceRect.minX + visibleSourceRect.maxX) / 2;
    const vcy = (visibleSourceRect.minY + visibleSourceRect.maxY) / 2;
    const dx = targetBounds.cx - vcx;
    const dy = targetBounds.cy - vcy;
    const edge = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top');
    return {kind: 'LOCATOR', edge, targetBounds};
  }

  const projectedLongest = Math.max(targetBounds.width, targetBounds.height) * Math.max(0.01, cameraScale);
  if (projectedLongest <= 48) {
    if (paneWidth < 240 || paneHeight < 240) {
      return {kind: 'FOCUS_CHIP', targetBounds};
    }
    const nx = (targetBounds.cx - visibleSourceRect.minX) / Math.max(1, visibleSourceRect.maxX - visibleSourceRect.minX);
    const ny = (targetBounds.cy - visibleSourceRect.minY) / Math.max(1, visibleSourceRect.maxY - visibleSourceRect.minY);
    const corners = [
      {id: 'TR', x: 1, y: 0},
      {id: 'TL', x: 0, y: 0},
      {id: 'BR', x: 1, y: 1},
      {id: 'BL', x: 0, y: 1},
    ];
    let best = corners[0];
    let bestDist = -1;
    for (const c of corners) {
      const dist = Math.hypot(c.x - nx, c.y - ny);
      if (dist > bestDist + 1e-9) {
        bestDist = dist;
        best = c;
      }
    }
    const magnification = Math.min(16, Math.max(1, 112 / Math.max(1, Math.max(targetBounds.width, targetBounds.height))));
    return {kind: 'LOUPE', corner: best.id, sizePx: 160, magnification, targetBounds};
  }
  return {kind: 'NONE'};
}

/**
 * Multi-turn L2 clutter suppression:
 * - Active turn: 100% opacity, labels visible, interactive
 * - Immediately preceding activated turn on this frame: 20% ghost outline, labels hidden, non-interactive
 * - Earlier turns: archived (0% hidden, reachable via terminal [overlay:tN] time-travel)
 * - Explicitly pinned layers retain user opacity.
 */
export function computeTurnVisibility(turns = [], activeTurnId, pinnedIds = new Set()) {
  const ordered = turns.filter(Boolean);
  const activeIdx = ordered.findIndex(t => t.turnId === activeTurnId);
  const prevTurnId = activeIdx > 0 ? ordered[activeIdx - 1].turnId : null;
  return ordered.map(t => {
    const pinned = pinnedIds.has(t.turnId);
    if (t.turnId === activeTurnId) {
      return {turnId: t.turnId, opacity: 1, showLabels: true, interactive: true, state: 'ACTIVE', pinned};
    }
    if (pinned) {
      return {turnId: t.turnId, opacity: 0.85, showLabels: true, interactive: true, state: 'PINNED', pinned: true};
    }
    if (t.turnId === prevTurnId) {
      return {turnId: t.turnId, opacity: 0.2, showLabels: false, interactive: false, state: 'GHOST', pinned: false};
    }
    return {turnId: t.turnId, opacity: 0, showLabels: false, interactive: false, state: 'ARCHIVED', pinned: false};
  });
}

function sameOrigin(viewport, origin) {
  if (!viewport || !origin) return false;
  return (
    String(viewport.projectId || '') === String(origin.projectId || '') &&
    String(viewport.tabId || 'main') === String(origin.tabId || 'main') &&
    String(viewport.paneId || 'primary') === String(origin.paneId || 'primary') &&
    sameImageRef(viewport.base, origin.base) &&
    Number(viewport.navEpoch ?? 0) === Number(origin.navEpoch ?? 0) &&
    Number(viewport.intentEpoch ?? 0) === Number(origin.intentEpoch ?? 0) &&
    Number(viewport.presentationSlot ?? 0) === Number(origin.presentationSlot ?? 0)
  );
}

function dependenciesCurrent(viewport, bundle) {
  if (!Array.isArray(bundle?.schemeDeps) || !bundle.schemeDeps.length) return true;
  if (!viewport?.schemeFingerprint) return true;
  return bundle.schemeDeps.every(dep => !dep.rev || dep.rev === viewport.schemeFingerprint);
}

function wouldChangePinnedSnapshot(viewport, bundle) {
  if (!viewport?.pinned) return false;
  const subjects = distinctSubjects(bundle);
  if (subjects.length > 1) return true;
  if (subjects.length === 1 && !sameImageRef(viewport.base, subjects[0])) return true;
  return (bundle?.outputs || []).length > 0;
}

function selectPrimaryOutput(bundle) {
  const outputs = Array.isArray(bundle?.outputs) ? bundle.outputs : [];
  if (bundle?.primary) return bundle.primary;
  const firstRaster = outputs.find(o => o.layer === LAYER_KIND.L4 || o.kind === 'raster');
  if (firstRaster) return firstRaster;
  return outputs[0] || null;
}

function routeInner(viewportState, bundle, trigger) {
  const subjects = distinctSubjects(bundle);
  const outputs = Array.isArray(bundle?.outputs) ? bundle.outputs : [];
  const primary = selectPrimaryOutput(bundle);

  // Rule 1: >= 3 distinct subjects -> CONTACT filtered filmstrip; keep main canvas untouched
  if (subjects.length >= 3) {
    return {
      layout: 'CONTACT',
      camera: 'KEEP',
      subjects,
      accessory: {kind: 'NONE'},
    };
  }

  // Rule 2: Exactly 2 distinct subjects -> SPLIT 2-Up comparison
  if (subjects.length === 2) {
    const sync = canSyncSplitCameras(bundle.registration);
    return {
      layout: 'SPLIT',
      camera: sync ? 'MATCH_REGISTERED' : 'FIT_NATIVE',
      syncCameras: sync,
      left: subjects[0],
      right: subjects[1],
      divider: 0.5,
      accessory: {kind: 'NONE'},
    };
  }

  const base = subjects[0] || viewportState?.base;

  // Rules 3-5: Derived raster (L4) on single subject
  if (primary && (primary.layer === LAYER_KIND.L4 || primary.kind === 'raster')) {
    if (isCommonGrid(base, primary)) {
      if (BLEND_SEMANTIC_TYPES.has(primary.semanticType)) {
        return {
          layout: 'BLEND',
          camera: 'KEEP',
          opacity: 0.45,
          sampling: primary.semanticType === 'heatmap' ? 'linear-scalar-lut' : 'nearest',
          primary,
          accessory: {kind: 'NONE'},
        };
      }
      return {
        layout: 'CURTAIN',
        camera: 'KEEP',
        divider: 0.5,
        primary,
        accessory: {kind: 'NONE'},
      };
    }
    const sync = canSyncSplitCameras(primary.registration);
    return {
      layout: 'SPLIT',
      camera: sync ? 'MATCH_REGISTERED' : 'FIT_NATIVE',
      syncCameras: sync,
      left: base,
      right: primary,
      divider: 0.5,
      accessory: {kind: 'NONE'},
    };
  }

  // Rule 6: Single subject + vectors / run / focus -> IN_PLACE (never opens a new image!)
  const vectorShapes = outputs
    .filter(o => o.layer === LAYER_KIND.L2 || o.layer === LAYER_KIND.L3 || o.kind === 'vector')
    .flatMap(o => Array.isArray(o.shapes) ? o.shapes : []);
  const targetBounds = bundle.focus?.bounds || computeBounds(vectorShapes);

  if (outputs.length > 0 || targetBounds) {
    if (trigger === 'JUMP' || trigger === 'OPEN_NEW') {
      return {
        layout: 'IN_PLACE',
        camera: targetBounds ? 'FIT_TARGET' : 'KEEP',
        targetBounds,
        primary,
        accessory: {kind: 'NONE'},
      };
    }
    const accessory = targetBounds
      ? computeFocusAccessory({
          targetBounds,
          visibleSourceRect: viewportState?.visibleSourceRect,
          cameraScale: viewportState?.cameraScale ?? 1,
          paneWidth: viewportState?.paneWidth ?? 800,
          paneHeight: viewportState?.paneHeight ?? 600,
        })
      : {kind: 'NONE'};
    return {
      layout: 'IN_PLACE',
      camera: 'KEEP',
      targetBounds,
      primary,
      accessory,
    };
  }

  // Rule 7: No visual output -> terminal text only
  return {
    layout: 'NONE',
    camera: 'KEEP',
    accessory: {kind: 'NONE'},
  };
}

/**
 * Outer deterministic presentation router.
 * Takes the FIRST matching priority rule (1..8).
 */
export function decidePresentation(viewportState, userActivity = {}, agentEvent = {}) {
  const trigger = agentEvent.trigger || 'ASYNC';
  const bundle = agentEvent.bundle;

  // Priority 1: Duplicate eventId check
  if (agentEvent.eventId && viewportState?.seenEvents?.has?.(agentEvent.eventId)) {
    const prev = viewportState.seenEvents.get(agentEvent.eventId);
    if (prev.digest && agentEvent.digest && prev.digest !== agentEvent.digest) {
      return {disposition: 'ERROR', reason: 'DUPLICATE_EVENT_DIGEST_MISMATCH', eventId: agentEvent.eventId};
    }
    return {disposition: 'NOOP', reason: 'DUPLICATE_EVENT', prior: prev};
  }

  // Priority 2: Incomplete streaming bundle -> store telemetry only
  if (!bundle || agentEvent.complete === false) {
    return {disposition: 'STORE', reason: 'INCOMPLETE_BUNDLE'};
  }

  // Priority 3: Validate geometry & frame declarations
  for (const out of bundle.outputs || []) {
    if (out.kind === 'vector' || out.layer === LAYER_KIND.L2 || out.layer === LAYER_KIND.L3) {
      for (const shape of out.shapes || []) {
        if (!isValidGeometry(shape.geometry || shape)) {
          return {disposition: 'ERROR', reason: 'INVALID_GEOMETRY', outputId: out.id || null};
        }
      }
    }
  }

  // Priority 4: Transient hover preview
  if (trigger === 'PREVIEW') {
    return {disposition: 'PREVIEW', bundle};
  }

  // Priority 5: Explicit jump while user is actively drawing/capturing/composing -> deferred chip
  if ((trigger === 'JUMP' || trigger === 'OPEN_NEW') &&
      (userActivity.pointerCapture || userActivity.geometryDraft || userActivity.composition)) {
    return {
      disposition: 'CHIP',
      reason: 'DEFERRED_DURING_EDIT',
      chip: {turnId: bundle.turnId, base: bundle.base, outputCount: (bundle.outputs || []).length},
    };
  }

  // Priority 6: Anti-Hijack for ASYNC delivery
  if (trigger === 'ASYNC') {
    const idle = !(
      userActivity.pointerCapture ||
      userActivity.geometryDraft ||
      userActivity.composition ||
      userActivity.promptDirty ||
      userActivity.terminalSelection ||
      userActivity.pickerOpen ||
      userActivity.overlayOpen ||
      userActivity.historyInspect
    );
    const autoEligible =
      (userActivity.windowActive !== false) &&
      sameOrigin(viewportState, bundle.origin) &&
      idle &&
      !viewportState?.pinned &&
      dependenciesCurrent(viewportState, bundle);

    if (!autoEligible) {
      return {
        disposition: 'CHIP',
        reason: 'ANTI_HIJACK',
        chip: {
          turnId: bundle.turnId,
          base: bundle.base,
          outputCount: (bundle.outputs || []).length,
          stale: !dependenciesCurrent(viewportState, bundle),
        },
      };
    }
  }

  // Priority 7: Strict 2-condition OPEN_TAB predicate
  const forkRequired =
    trigger === 'OPEN_NEW' ||
    (trigger === 'JUMP' && viewportState?.pinned === true && wouldChangePinnedSnapshot(viewportState, bundle));

  const inner = routeInner(viewportState, bundle, trigger);
  if (forkRequired) {
    return {disposition: 'OPEN_TAB', ...inner};
  }

  // Priority 8: Apply in place
  return {disposition: 'APPLY', ...inner};
}
