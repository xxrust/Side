import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { JSDOM } = require('../../qa/node_modules/jsdom');
const esbuild = require('esbuild');

test('ImageRenderer renders lightweight vector_overlay primitives synced to source viewBox and clears cleanly', async () => {
  const root = path.resolve(new URL('..', import.meta.url).pathname);
  const built = await esbuild.build({
    stdin: {
      contents: "export { ImageRenderer } from './src/image-renderer.js'; export { extractVectorOverlay } from './src/node-output-view.js';",
      resolveDir: root,
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: '__VectorTest',
    platform: 'browser',
    loader: { '.css': 'empty' },
    target: 'es2022',
    logLevel: 'silent',
    define: { 'import.meta.env': JSON.stringify({ VITE_INSPECTION_QA: '0' }) },
  });

  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', runScripts: 'outside-only' });
  dom.window.eval(built.outputFiles[0].text);
  const { ImageRenderer, extractVectorOverlay } = dom.window.__VectorTest;

  const renderer = new ImageRenderer({ label: 'Vector Test' });
  dom.window.document.body.append(renderer.root);
  renderer.source = { src: 'data:image/png;base64,iVBORw0KGgo=', width: 1280, height: 1024 };

  const overlay = {
    schema: 'agentcv-vector-overlay-1',
    rects: [{ x: 100, y: 120, width: 300, height: 240, color: '#16a34a', label: 'Lid' }],
    polygons: [{ points: [[10, 10], [50, 10], [50, 50]], color: '#2563eb', label: 'Pkg' }],
    lines: [{ x1: 0, y1: 0, x2: 100, y2: 100, dashed: true, color: '#dc2626' }],
    circles: [{ cx: 640, cy: 512, r: 45, color: '#d97706' }],
    points: [{ x: 200, y: 200, color: '#ef4444' }],
    labels: [{ x: 20, y: 30, text: 'GOOD · clearance=+18.4px' }],
  };

  renderer.setVectorOverlay(overlay);
  assert.equal(renderer.overlaySvg.style.display, 'block');
  assert.equal(renderer.overlaySvg.getAttribute('viewBox'), '0 0 1280 1024');
  assert.equal(renderer.overlaySvg.querySelectorAll('rect').length, 1);
  assert.equal(renderer.overlaySvg.querySelectorAll('polygon').length, 1);
  assert.equal(renderer.overlaySvg.querySelectorAll('line').length, 1);
  assert.equal(renderer.overlaySvg.querySelectorAll('circle').length, 2);
  assert.ok(renderer.overlaySvg.textContent.includes('GOOD · clearance=+18.4px'));

  renderer.clear();
  assert.equal(renderer.overlaySvg.style.display, 'none');
  assert.equal(renderer.overlaySvg.children.length, 0);

  assert.deepEqual(extractVectorOverlay({ result: { vector_overlay: overlay } }), overlay);
  assert.deepEqual(
    extractVectorOverlay({ artifacts: [{ id: 'vector_overlay', type: 'json', data: overlay }] }),
    overlay
  );
  assert.equal(extractVectorOverlay({ result: {} }), null);
  dom.window.close();
});
