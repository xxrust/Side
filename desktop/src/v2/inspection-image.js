import {paintStructuredOverlay} from './structured-overlay.js';
import {loadRaster, pixelReading, wheelScale, zoomAt} from './image-pixels.js';

const zero = {x: 0, y: 0};

// Only translate between views when the producer identifies the original pixel grid.
function sourceOrigin(artifact, image, frame) {
  if (!image || (artifact.imageId && artifact.imageId !== image.id)) return null;
  const crop = artifact.cropOrigin;
  if (crop && [crop.x, crop.y].every(Number.isInteger) &&
      crop.width === frame.width && crop.height === frame.height) return crop;
  const registration = artifact.registration;
  const identity = registration?.verified && registration.kind === 'identity' &&
    !(registration.offsetX || registration.offsetY);
  const original = identity || ['original-pixels', 'original-image-pixels'].includes(artifact.coordinateSpace);
  return original && frame.width === image.width && frame.height === image.height ? zero : null;
}

export function inspectionImage({store, image, artifact, artifactURL, lines = [], overlay, caption}) {
  const doc = document;
  const win = doc.defaultView;
  const make = (tag, cls, text) => {
    const node = doc.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const figure = make('figure', 'v2-inspection-image');
  const tools = make('div', 'v2-image-controls');
  const surface = make('canvas', 'v2-image-surface');
  const reading = make('output', 'v2-image-reading', '—');
  const zoom = make('span', 'v2-image-scale');
  const button = (label, click) => {
    const b = make('button', 'v2-tui-hint', label);
    b.type = 'button';
    b.onclick = click;
    tools.append(b);
    return b;
  };
  const available = new Map();
  if (image) available.set('original', {load: () => store.loadImageBitmap(image)});
  if (artifact) available.set('output', {load: async () => loadRaster(await artifactURL())});
  const hasLines = Boolean(lines.length || overlay);
  let kind = image && overlay?.items?.some(item => item.measurementRole) ? 'original' : artifact ? 'output' : 'original';
  let frame, origin, camera, drag, pointer, observer, probe, ticket = 0;
  let selection = 0, loading = false;
  let active = false, disposed = false, showLines = true, dirty = true;
  let width = 0, height = 0;
  const choices = [];
  if (available.size > 1) {
    for (const key of available.keys()) {
      choices.push([key, button(key === 'original' ? '原图' : '步骤图', () => select(key))]);
    }
  }
  const lineButton = hasLines && button('检测线', () => {
    showLines = !showLines;
    lineButton.setAttribute('aria-pressed', String(showLines));
    schedule(true);
  });
  if (lineButton) lineButton.setAttribute('aria-pressed', 'true');
  button('适应', () => { camera = null; schedule(true); });
  button('1:1', () => {
    if (!camera) return;
    zoomAt(camera, toSource({x: width / 2, y: height / 2}), 1);
    camera.fitted = false;
    schedule(true);
  });
  tools.append(zoom);
  surface.title = '滚轮缩放 · 拖动平移';
  surface.setAttribute('aria-label', caption || artifact?.label || '本图实测');
  figure.append(tools, surface, reading);
  const description = make('figcaption', '', caption);
  figure.append(description);

  function toSource(p) {
    return {x: (p.x - camera.x) / camera.scale, y: (p.y - camera.y) / camera.scale};
  }
  function point(event) {
    const rect = surface.getBoundingClientRect();
    return {x: event.clientX - rect.left, y: event.clientY - rect.top};
  }
  function schedule(repaint) {
    dirty ||= repaint;
    if (active && !disposed && !ticket && win?.requestAnimationFrame) ticket = win.requestAnimationFrame(draw);
  }
  function draw() {
    ticket = 0;
    if (!active || !frame) return;
    const w = surface.clientWidth, h = surface.clientHeight;
    if (!w || !h) return;
    if (w !== width || h !== height) {
      if (camera?.fitted) camera = null;
      else if (camera) { camera.x += (w - width) / 2; camera.y += (h - height) / 2; }
      width = w;
      height = h;
      dirty = true;
    }
    if (!camera) {
      const scale = Math.min(32, w / frame.width, h / frame.height);
      camera = {scale, x: (w - frame.width * scale) / 2, y: (h - frame.height * scale) / 2, fitted: true};
    }
    if (dirty) {
      const dpr = win.devicePixelRatio || 1;
      const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
      if (surface.width !== bw || surface.height !== bh) { surface.width = bw; surface.height = bh; }
      const ctx = surface.getContext('2d');
      ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.translate(camera.x, camera.y);
      ctx.scale(camera.scale, camera.scale);
      ctx.imageSmoothingEnabled = camera.scale < 1;
      ctx.drawImage(frame.bitmap, 0, 0, frame.width, frame.height);
      if (kind === 'original' && showLines && lines.length) {
        ctx.strokeStyle = win.getComputedStyle(figure).getPropertyValue('--cyan').trim() || '#32c5f4';
        ctx.lineWidth = 2 / camera.scale;
        ctx.beginPath();
        for (const {from, to} of lines) { ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); }
        ctx.stroke();
      }
      if (kind === 'original' && showLines && overlay) {
        ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
        paintStructuredOverlay(ctx, overlay, p => ({x: camera.x + p.x * camera.scale, y: camera.y + p.y * camera.scale}));
      }
      zoom.textContent = Math.round(camera.scale * 100) + '%';
      dirty = false;
    }
    const p = pointer && toSource(pointer);
    if (!p || p.x < 0 || p.y < 0 || p.x >= frame.width || p.y >= frame.height) {
      reading.textContent = '—';
      return;
    }
    if (!probe) {
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 1;
      probe = canvas.getContext('2d', {willReadFrequently: true});
    }
    const x = Math.floor(p.x), y = Math.floor(p.y);
    const coords = kind === 'original' ? `原图 ${x}, ${y}` :
      `输出 ${x}, ${y}` + (origin ? ` · 原图 ${x + origin.x}, ${y + origin.y}` : '');
    reading.textContent = `${coords} px · ${pixelReading(probe, frame, x, y)}`;
  }

  async function select(next) {
    if (disposed || !active || (next === kind && (frame || loading))) return;
    const version = ++selection;
    loading = true;
    const previousOrigin = origin;
    const previousCamera = camera && {...camera};
    if (frame) available.get(kind).camera = previousCamera;
    const entry = available.get(next);
    kind = next;
    frame = origin = camera = drag = null;
    if (surface.width) surface.width = surface.width;
    reading.textContent = '载入中…';
    zoom.textContent = '';
    description.textContent = next === 'output' ? (artifact.label || artifact.name || artifact.id) : (caption || image?.name || '原图');
    surface.setAttribute('aria-label', description.textContent);
    choices.forEach(([key, b]) => b.setAttribute('aria-pressed', String(key === kind)));
    if (lineButton) lineButton.hidden = next !== 'original';
    try {
      const pending = entry.pending ||= Promise.resolve().then(entry.load);
      const loaded = await pending;
      if (disposed || version !== selection) return;
      if (!loaded?.width || !loaded.height) throw Error('图像像素不可用');
      frame = loaded;
      origin = next === 'original' ? zero : sourceOrigin(artifact, image, frame);
      if (origin && previousOrigin && previousCamera) {
        camera = {...previousCamera, fitted: false};
        camera.x += (origin.x - previousOrigin.x) * camera.scale;
        camera.y += (origin.y - previousOrigin.y) * camera.scale;
      } else camera = entry.camera;
      reading.textContent = '—';
      schedule(true);
    } catch (error) {
      entry.pending = null;
      if (!disposed && version === selection) reading.textContent = '图像载入失败 · ' + error.message;
    } finally {
      if (version === selection) loading = false;
    }
  }
  surface.addEventListener('wheel', e => {
    if (!frame || !camera) return;
    e.preventDefault();
    pointer = point(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
    zoomAt(camera, toSource(pointer), wheelScale(camera.scale, e.deltaY * unit));
    camera.fitted = false;
    schedule(true);
  }, {passive: false});
  surface.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !camera || drag) return;
    pointer = point(e);
    drag = {id: e.pointerId, last: pointer};
    surface.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  surface.addEventListener('pointermove', e => {
    pointer = point(e);
    if (drag && drag.id === e.pointerId && camera) {
      camera.x += pointer.x - drag.last.x;
      camera.y += pointer.y - drag.last.y;
      camera.fitted = false;
      drag.last = pointer;
      schedule(true);
    } else schedule(false);
  });
  surface.addEventListener('lostpointercapture', () => { drag = null; });
  surface.addEventListener('pointerleave', () => { pointer = null; schedule(false); });

  return {
    figure,
    setOverlay(next) { overlay = next; schedule(true); },
    setVisible(visible) {
      active = visible;
      if (!visible) { pointer = drag = null; return; }
      if (!observer && win?.ResizeObserver) {
        observer = new win.ResizeObserver(() => schedule(true));
        observer.observe(surface);
      }
      if (!frame) select(kind);
      else schedule(true);
    },
    dispose() {
      disposed = true;
      observer?.disconnect();
      if (ticket) win.cancelAnimationFrame(ticket);
      available.clear();
      frame = probe = null;
    },
  };
}
