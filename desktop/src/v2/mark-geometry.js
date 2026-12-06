// Rect min/max describe its unrotated box; positive angles turn clockwise in image coordinates.
const radians = degrees => degrees * Math.PI / 180;

// Translate to the first vertex before solving the two perpendicular bisectors.
export function circleThroughThreePoints(a, b, c) {
  const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y;
  const cross = bx * cy - by * cx;
  const longest = Math.max(Math.hypot(bx, by), Math.hypot(cx, cy), Math.hypot(cx - bx, cy - by));
  // Reject triangles thinner than a quarter of a source pixel, including repeated clicks.
  if (!longest || Math.abs(cross) <= longest * 0.25) return null;
  const bb = bx * bx + by * by, cc = cx * cx + cy * cy;
  const x = (bb * cy - cc * by) / (2 * cross), y = (bx * cc - cx * bb) / (2 * cross);
  const r = Math.hypot(x, y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r) || r <= 0) return null;
  return {kind:'circle', center:{x:a.x + x, y:a.y + y}, r};
}

export function rectDimensions(g) {
  return {x:(g.min.x + g.max.x) / 2, y:(g.min.y + g.max.y) / 2,
    width:g.max.x - g.min.x, height:g.max.y - g.min.y, angleDeg:g.angleDeg || 0};
}

function makeRect({x, y, width, height, angleDeg}) {
  return {kind:'rect', min:{x:x - width / 2, y:y - height / 2},
    max:{x:x + width / 2, y:y + height / 2}, ...(angleDeg && {angleDeg})};
}

function rotate(x, y, degrees) {
  const a = radians(degrees), c = Math.cos(a), s = Math.sin(a);
  return {x:x * c - y * s, y:x * s + y * c};
}

function rectPoint(box, dx, dy) {
  const p = rotate(dx, dy, box.angleDeg);
  return {x:box.x + p.x, y:box.y + p.y};
}

const directions = [[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]];
export function rectCorners(g) {
  const box = rectDimensions(g);
  return [0,2,4,6].map(i => rectPoint(box, directions[i][0] * box.width / 2, directions[i][1] * box.height / 2));
}

export function markHandles(g, scale) {
  if (g.kind === 'rect') {
    const box = rectDimensions(g);
    const grips = directions.map(([dx, dy]) => ({
      dx, dy, p:rectPoint(box, dx * box.width / 2, dy * box.height / 2),
    }));
    grips.push({rotate:true, p:rectPoint(box, 0, -box.height / 2 - 24 / scale)});
    return grips;
  }
  if (g.kind === 'circle') {
    return [[1,0],[0,1],[-1,0],[0,-1]].map(([dx,dy]) => ({p:{x:g.center.x + dx*g.r, y:g.center.y + dy*g.r}}));
  }
  return (g.vertices || g.ends || []).map((p, index) => ({p, index}));
}

export function reshapeMark(g, handle, p) {
  if (g.kind === 'circle') return {...g, r:Math.hypot(p.x - g.center.x, p.y - g.center.y)};
  if (g.kind === 'rect') {
    const box = rectDimensions(g);
    if (handle.rotate) return {...g, angleDeg:Math.atan2(p.y-box.y, p.x-box.x) * 180/Math.PI + 90};
    const local = rotate(p.x-box.x, p.y-box.y, -box.angleDeg);
    const {dx, dy} = handle;
    const width = dx ? Math.max(0.01, box.width/2 + dx*local.x) : box.width;
    const height = dy ? Math.max(0.01, box.height/2 + dy*local.y) : box.height;
    const center = rectPoint(box, dx*(width-box.width)/2, dy*(height-box.height)/2);
    return makeRect({...box, ...center, width, height});
  }
  const key = g.ends ? 'ends' : 'vertices';
  return {...g, [key]:g[key].map((v, i) => i === handle.index ? p : v)};
}

export function dimensionFields(g) {
  if (g.kind === 'rect') {
    const {x,y,width,height,angleDeg} = rectDimensions(g);
    return [['中心 X',x],['中心 Y',y],['宽',width],['高',height],['顺时针角度 °',angleDeg]];
  }
  if (g.kind === 'circle') return [['圆心 X',g.center.x],['圆心 Y',g.center.y],['半径',g.r]];
  if (g.kind === 'point') return [['X',g.p.x],['Y',g.p.y]];
  return (g.ends || g.vertices).flatMap((p,i) => {
    const label = g.ends ? ['起点','终点'][i] : '顶点 ' + (i+1);
    return [[label+' X',p.x],[label+' Y',p.y]];
  });
}

export function geometryFromDimensions(g, values) {
  const [x,y,width,height,angleDeg] = values;
  if (g.kind === 'rect') return makeRect({x,y,width,height,angleDeg});
  if (g.kind === 'circle') return {...g,center:{x,y},r:width};
  if (g.kind === 'point') return {...g,p:{x,y}};
  const key = g.ends ? 'ends' : 'vertices';
  return {...g,[key]:g[key].map((_,i) => ({x:values[2*i],y:values[2*i+1]}))};
}
