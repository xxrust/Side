import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AnchorAllocator,
  parsePromptReferences,
  planLazyPixelPayload,
  parseTerminalTokens,
  formatQuoteToken,
} from '../src/v2/visual-ref-protocol.js';

test('AnchorAllocator is monotonic per image revision and never recycles deleted numbers', () => {
  const alloc = new AnchorAllocator();
  const imgA = {assetId: 'a', revision: 'r1', frame: 0};
  const imgB = {assetId: 'b', revision: 'r1', frame: 0};
  assert.equal(alloc.next(imgA), 1);
  assert.equal(alloc.next(imgA), 2);
  assert.equal(alloc.next(imgB), 1);
  assert.equal(alloc.next(imgA), 3);
});

test('parsePromptReferences handles CJK boundaries, ignores code spans/escapes/identifiers', () => {
  const refs = parsePromptReferences('看#1和#2之间的亮带，不像 @roi:未焊_23.bmp#3 那样连续；忽略 `code #4`、\\#5 和 abc#6x');
  assert.deepEqual(
    refs.map(r => [r.kind, r.qualified, r.target, r.number]),
    [
      ['roi', false, null, 1],
      ['roi', false, null, 2],
      ['roi', true, '未焊_23.bmp', 3],
    ],
  );
  assert.equal(formatQuoteToken({kind: 'roi', imageName: '未焊_23.bmp', number: 1}), '@roi:未焊_23.bmp#1');
});

test('planLazyPixelPayload generates clean overview + individual native crops + pairwise union crop', () => {
  const frame = {assetId: 'img-1', revision: 'sha1', width: 2048, height: 1536};
  const marks = [
    {id: 'm1', number: 1, geometry: {kind: 'rect', min: {x: 200, y: 300}, max: {x: 320, y: 420}}},
    {id: 'm2', number: 2, geometry: {kind: 'rect', min: {x: 500, y: 310}, max: {x: 640, y: 430}}},
  ];
  const plan = planLazyPixelPayload(frame, marks);
  assert.equal(plan.ok, true);
  assert.equal(plan.overview.width, 1280);
  assert.equal(plan.overview.height, 960);
  // 2 individual crops + 1 pairwise union crop covering the gap between #1 and #2
  assert.equal(plan.crops.length, 3);
  assert.equal(plan.crops[2].kind, 'union-crop');
  assert.ok(plan.crops[2].x <= 200 && plan.crops[2].x + plan.crops[2].width >= 640);
  assert.equal(plan.geometryManifest.length, 2);
});

test('parseTerminalTokens parses bracketed and @ tokens including [diff:a|b]', () => {
  const tokens = parseTerminalTokens('已标出 [overlay:t4] 与 [diff:未焊_23|正常_05]，可点 [roi:未焊_23#a1] 或 [run:r82]');
  assert.deepEqual(
    tokens.map(t => [t.kind, t.operands]),
    [
      ['overlay', ['t4']],
      ['diff', ['未焊_23', '正常_05']],
      ['roi', ['未焊_23#a1']],
      ['run', ['r82']],
    ],
  );
});
