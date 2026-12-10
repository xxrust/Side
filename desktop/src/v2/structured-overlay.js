import {resultGeometryPoints} from '../result-geometry.js';
export const contourObjects = run => (run?.structuredLayers || []).flatMap(layer => layer.objects || []);
const isModel = item => item.id.endsWith('-model') && item.points.length >= 20;

export function structuredOverlay(run) {
  const objects = contourObjects(run).map(({id = '', label = '', geometry}) => ({
    id, label, points: resultGeometryPoints(geometry),
    group: id.startsWith('lid') ? 'lid' : id.startsWith('pkg') ? 'pkg' : 'other',
  })).filter(item => item.points.length);
  const models = new Set(objects.filter(isModel).map(item => item.group));
  const edgeBadges = new Set();
  const items = objects.map(item => {
    const {id, label, points, group} = item;
    const isSupport = id.endsWith('-support') || label.includes('像素支持');
    const closed = !isSupport && isModel(item);
    let badge = null;
    if (closed) {
      badge = {lid: 'lid 盖板', pkg: 'pkg 底座'}[group] || label;
    } else if (!isSupport && points.length === 2 && group !== 'other' && !models.has(group) && !edgeBadges.has(group)) {
      badge = group;
      edgeBadges.add(group);
    }
    return {...item, color: {lid: '#38bdf8', pkg: '#34d399', other: '#f59e0b'}[group],
      isSupport, closed, dashed: /estimated|推估/i.test(label), lineWidth: closed ? 2 : 1.25, badge};
  });
  return items.length ? {kind: 'structured', items} : null;
}

export function paintStructuredOverlay(ctx, overlay, toScreen, paintBadge) {
  const badges = [];
  for (const item of overlay.items) {
    const points = item.points.map(toScreen);
    const [first, ...rest] = points;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = item.color;
    ctx.lineWidth = item.lineWidth;
    if (item.type === 'circle' && item.measurementRole) {
      const center = toScreen(item.geometry.center);
      const edge = toScreen({x: item.geometry.center.x + item.geometry.radius, y: item.geometry.center.y});
      ctx.beginPath();
      ctx.arc(center.x, center.y, Math.hypot(edge.x - center.x, edge.y - center.y), 0, Math.PI * 2);
      ctx.stroke();
    } else if (item.isSupport || !rest.length) {
      ctx.globalAlpha = item.isSupport ? 0.35 : 1;
      ctx.beginPath();
      for (const point of points) ctx.rect(point.x - 0.75, point.y - 0.75, 1.5, 1.5);
      ctx.fill();
    } else {
      if (item.dashed) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (const point of rest) ctx.lineTo(point.x, point.y);
      if (item.closed) ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
    if (item.badge) {
      const top = points.reduce((best, point) => point.y < best.y ? point : best, first);
      badges.push({...top, label: item.badge, color: item.color});
    }
  }
  for (const {x, y, label, color} of badges) paintBadge?.(label, x, Math.max(2, y - 19), color);
}
