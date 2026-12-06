export async function loadRaster(src) {
  if (!src) throw Error('没有可读取的图像像素');
  const bitmap = new Image();
  if (/^(agentcv-memory:\/\/localhost\/|https?:\/\/agentcv-memory\.localhost\/)/i.test(src)) bitmap.crossOrigin = 'anonymous';
  bitmap.src = src;
  await bitmap.decode();
  return {bitmap, width: bitmap.naturalWidth, height: bitmap.naturalHeight};
}

export function wheelScale(scale, deltaY) {
  return Math.max(Math.min(0.05, scale), Math.min(32, scale * Math.exp(-deltaY * 0.0018)));
}

// Keep the source pixel at the same screen position when changing magnification.
export function zoomAt(camera, point, scale) {
  camera.x += point.x * (camera.scale - scale);
  camera.y += point.y * (camera.scale - scale);
  camera.scale = scale;
}

export function pixelReading(ctx, frame, x, y) {
  if (!ctx || !frame?.bitmap || x < 0 || y < 0 || x >= frame.width || y >= frame.height) return '—';
  try {
    ctx.clearRect(0, 0, 1, 1);
    ctx.drawImage(frame.bitmap, Math.floor(x), Math.floor(y), 1, 1, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return r === g && g === b ? `Gray ${r}` : `RGB ${r},${g},${b}`;
  } catch {
    return '—';
  }
}
