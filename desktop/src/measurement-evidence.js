import {resultGeometryPoints} from './result-geometry.js';

const kinds = {
  'area-equivalent-circle': '面积等效圆',
  'fitted-circle': '拟合圆',
  'normal-segment': '法向量测线',
  segment: '量测线',
};
const items = value => Array.isArray(value) ? value : [];
const nonempty = value => typeof value === 'string' && value.length > 0;
const finitePoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const path = (points, min) => Array.isArray(points) && points.length >= min && points.every(finitePoint)
  && new Set(points.map(p => `${p.x},${p.y}`)).size >= min;
function supportsEquivalentRadius(points, {center, radius}) {
  let twiceArea = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [i, point] of points.entries()) {
    const next = points[(i + 1) % points.length];
    twiceArea += (point.x - center.x) * (next.y - center.y) - (point.y - center.y) * (next.x - center.x);
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  // Legacy producers round coordinates and radius to two decimal places.
  return center.x >= minX && center.x <= maxX && center.y >= minY && center.y <= maxY
    && Math.abs(Math.sqrt(Math.abs(twiceArea) / (2 * Math.PI)) - radius) <= 0.02;
}
export const measurementUnit = unit => ['um', 'µm'].includes(unit) ? 'μm' : unit;
export const measurementDefinitionValid = check => nonempty(check.measurementMetricId) && Object.hasOwn(kinds, check.measurementGeometry);

export function measurementEvidenceValid(e, binding) {
  if (!e || !Object.hasOwn(kinds, e.kind) || e.coordinateSpace !== 'original-image-pixels') return false;
  if (!['imageId', 'runId', 'nodeId', 'objectId', 'targetId', 'metricId', 'unit'].every(key => nonempty(e[key]))) return false;
  if (!Number.isFinite(e.value) || !Object.entries(binding).every(([key, value]) => e[key] === value)) return false;
  const g = e.geometry;
  if (e.kind.endsWith('circle')) {
    return finitePoint(g?.center) && Number.isFinite(g?.radius) && g.radius > 0 && !g.points && !g.vertices
      && path(e.sourceGeometry?.points, 3)
      && Object.keys(e.sourceGeometry).every(key => key === 'points')
      && (e.kind !== 'area-equivalent-circle' || supportsEquivalentRadius(e.sourceGeometry.points, g));
  }
  const sourceOk = e.sourceGeometry === undefined
    || (path(e.sourceGeometry?.points, 2) && Object.keys(e.sourceGeometry).every(key => key === 'points'));
  return g?.points?.length === 2 && path(g.points, 2) && sourceOk;
}

// Legacy SDK artifacts encode the metric, measurement geometry and object identity
// on the same measured row. The reducer's contour and rounded summary aren't inputs.
function legacyMeasurements(run) {
  const dots = run.artifacts?.find(a => a.type === 'json' && a.id === 'dots')?.data;
  const seats = run.artifacts?.find(a => a.type === 'json' && a.id === 'seats')?.data;
  const point = p => Array.isArray(p) ? {x: p[0], y: p[1]} : null;
  const unit = data => measurementUnit(data?.unit);
  return [
    ...items(dots?.rows).filter(row => row?.measured === true && nonempty(row.instanceId) && nonempty(row.pad) && Array.isArray(row.center_xy)).map(row => ({
      objectId: row.instanceId, targetId: row.pad, metricId: 'equivalent-radius',
      label: `${row.instanceId} · ${row.pad}`, kind: 'area-equivalent-circle',
      value: row.equivalent_radius_um, unit: unit(dots),
      geometry: {center: point(row.center_xy), radius: row.equivalent_radius_px},
      sourceGeometry: {points: items(row.outline_xy).map(point)},
    })),
    ...items(dots?.rows).flatMap(row => {
      if (row?.measured !== true || !nonempty(row.instanceId) || !nonempty(row.pad) || !row.center_to_rim) return [];
      const out = [];
      const top = row.center_to_rim.top;
      if (top && Number.isFinite(top.distance_um) && items(top.endpoints_xy).length === 2 && items(top.endpoints_xy).every(Array.isArray)) {
        const fitted = items(top.fitted_line_xy).filter(Array.isArray).map(point);
        out.push({
          objectId: row.instanceId, targetId: row.pad, metricId: 'center-to-top',
          label: `${row.instanceId} · ${row.pad}`, kind: 'normal-segment',
          value: top.distance_um, unit: unit(dots),
          geometry: {points: items(top.endpoints_xy).map(point)},
          ...(fitted.length >= 2 ? {sourceGeometry: {points: fitted}} : {}),
        });
      }
      const sideKey = row.side || (row.pad === 'padA' ? 'right' : 'left');
      const side = row.center_to_rim[sideKey];
      if (side && Number.isFinite(side.distance_um) && items(side.endpoints_xy).length === 2 && items(side.endpoints_xy).every(Array.isArray)) {
        const fitted = items(side.fitted_line_xy).filter(Array.isArray).map(point);
        out.push({
          objectId: row.instanceId, targetId: row.pad, metricId: 'center-to-side',
          label: `${row.instanceId} · ${row.pad}`, kind: 'normal-segment',
          value: side.distance_um, unit: unit(dots),
          geometry: {points: items(side.endpoints_xy).map(point)},
          ...(fitted.length >= 2 ? {sourceGeometry: {points: fitted}} : {}),
        });
      }
      return out;
    }),
    ...items(seats?.rows).filter(row => row?.measured === true && nonempty(row.instanceId) && items(row.gap_endpoints_xy).every(Array.isArray)).map(row => ({
      objectId: row.instanceId, targetId: 'padC', metricId: 'normal-distance',
      label: `${row.instanceId} · padC`, kind: 'normal-segment',
      value: row.midpoint_normal_distance_um, unit: unit(seats),
      geometry: {points: items(row.gap_endpoints_xy).map(p => point(p))},
    })),
  ].filter(e => e.unit === 'μm' && e.value > 0);
}

export function runMeasurementEvidence(image, run) {
  if (!image?.id || run?.status !== 'SUCCEEDED' || run.execution?.status === 'FAULT' || run.result?.valid === false
    || (run.imageId && run.imageId !== image.id)) return [];
  const sources = items(run.sourceBinding?.images);
  const source = sources.find(s => s.imageId === image.id);
  const imageContent = image.contentSha256 || image.assetRef?.sha256;
  if (!source || (source.contentSha256 && imageContent && source.contentSha256 !== imageContent)
    || (!source.contentSha256 && source.imageSha256 && image.sha256 && source.imageSha256 !== image.sha256)
    || (source.width && image.width && source.width !== image.width)
    || (source.height && image.height && source.height !== image.height)) return [];
  const binding = {imageId: image.id, runId: run.runId, nodeId: run.schemeNodeId};
  const declared = run.result?.measurementEvidence;
  const candidates = declared === undefined && sources.length === 1
    ? legacyMeasurements(run).map(e => ({...e, ...binding, coordinateSpace: 'original-image-pixels'}))
    : items(declared).map(e => e && ({...e, unit: measurementUnit(e.unit)}));
  const byTarget = new Map();
  for (const e of candidates) {
    if (!measurementEvidenceValid(e, binding)) continue;
    const key = JSON.stringify([e.objectId, e.targetId, e.metricId]);
    byTarget.set(key, byTarget.has(key) ? null : e);
  }
  return [...byTarget.values()].filter(Boolean);
}

export function checkMeasurementEvidence(sample, check, instance) {
  const e = instance?.measurementEvidence;
  const step = sample?.stepEvidence?.[check.nodeId];
  if (!instance || !step?.runId || step.imageId !== sample.id || step.status !== 'SUCCEEDED'
    || ['NOT_FOUND', 'BLOCKED_UPSTREAM', 'FAULT'].includes(instance.status)
    || (instance.workpieceId && instance.workpieceId !== instance.objectId)) return null;
  const binding = {
    imageId: sample.id, runId: step.runId, nodeId: check.nodeId, metricId: check.measurementMetricId,
    objectId: instance.objectId, targetId: instance.targetId,
    unit: measurementUnit(check.unit), value: instance.value, kind: check.measurementGeometry,
  };
  return measurementEvidenceValid(e, binding) ? e : null;
}

export function measurementOverlays(e) {
  const key = JSON.stringify([e.runId, e.objectId, e.targetId, e.metricId]);
  const circle = e.kind.endsWith('circle');
  const overlay = (role, label, type, geometry, closed = false) => ({
    id: `${key}:${role}`, role, type, label, geometry, points: resultGeometryPoints(geometry), closed,
  });
  if (!circle) {
    return [
      ...(path(e.sourceGeometry?.points, 2) ? [overlay('source', '基准拟合直边', 'line', e.sourceGeometry)] : []),
      overlay('measurement', kinds[e.kind], 'line', e.geometry),
    ];
  }
  const {center, radius} = e.geometry;
  return [
    overlay('source', e.kind === 'area-equivalent-circle' ? '面积计算轮廓' : '拟合依据轮廓', 'polyline', e.sourceGeometry, true),
    overlay('measurement', kinds[e.kind], 'circle', e.geometry, true),
    overlay('radius', '像素半径 R', 'line', {points: [center, {x: center.x + radius, y: center.y}]}),
  ];
}
