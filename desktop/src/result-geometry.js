// Convert only geometry recorded by the producer; never estimate a detected shape.
export function resultGeometryPoints(geometry = {}) {
  const point = p => Array.isArray(p) ? {x: p[0], y: p[1]} : {x: p?.x, y: p?.y};
  const valid = p => Number.isFinite(p.x) && Number.isFinite(p.y);
  const points = geometry.points || geometry.vertices;
  if (Array.isArray(points)) return points.map(point).filter(valid);
  const center = point(geometry.center || {x: geometry.cx, y: geometry.cy});
  const radius = geometry.radius ?? geometry.r;
  if (valid(center) && Number.isFinite(radius) && radius > 0) {
    return Array.from({length: 65}, (_, i) => ({x: center.x + radius * Math.cos(i * Math.PI / 32), y: center.y + radius * Math.sin(i * Math.PI / 32)}));
  }
  if (geometry.from && geometry.to) return [point(geometry.from), point(geometry.to)].filter(valid);
  const {x, y} = geometry;
  const width = geometry.width ?? geometry.w, height = geometry.height ?? geometry.h;
  if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) return [{x, y}, {x: x + width, y}, {x: x + width, y: y + height}, {x, y: y + height}, {x, y}];
  return [];
}
