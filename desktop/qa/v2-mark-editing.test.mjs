import assert from 'node:assert/strict';
import test from 'node:test';
import {computeBounds, isValidGeometry} from '../src/v2/co-annotation-router.js';
import {planLazyPixelPayload} from '../src/v2/visual-ref-protocol.js';
import {circleThroughThreePoints, markHandles, rectCorners, reshapeMark, geometryFromDimensions} from '../src/v2/mark-geometry.js';
import {aliasSuggestions, rememberAlias} from '../src/v2/mark-aliases.js';
import {SessionStore} from '../src/v2/session-store.js';

test('rotated rectangle grip resizes along local axes and keeps the opposite corner fixed', () => {
  const rect = {kind:'rect',min:{x:10,y:20},max:{x:90,y:60},angleDeg:45};
  const grips = markHandles(rect, 2), opposite = grips[0].p;
  const resized = reshapeMark(rect, grips[4], {x:grips[4].p.x+8,y:grips[4].p.y+14});
  const anchor = rectCorners(resized)[0];
  assert.ok(Math.hypot(anchor.x-opposite.x, anchor.y-opposite.y) < 1e-8);
  const rotation = reshapeMark(rect, grips.at(-1), {x:100,y:40});
  assert.equal(rotation.angleDeg,90);
  const bounds = computeBounds([rotation]);
  assert.ok(Math.abs(bounds.minX-30) < 1e-9);
  assert.deepEqual([bounds.minY,bounds.maxX,bounds.maxY],[0,70,80]);
  assert.equal(isValidGeometry({...rect,angleDeg:Infinity}),false);
  assert.equal(isValidGeometry(geometryFromDimensions(rect,[1,2,-3,40,20])),false);
});

test('Agent receives the rotated crop, arrow tip and confirmed names', () => {
  const rect = {kind:'rect',min:{x:20,y:50},max:{x:140,y:70},angleDeg:90};
  const arrow = {kind:'arrow',ends:[{x:3,y:9},{x:25,y:32}]};
  const marks = [{number:1,label:'底座',geometry:rect},{number:2,label:'偏移方向',geometry:arrow}];
  const plan = planLazyPixelPayload({width:200,height:180},marks);
  assert.deepEqual(plan.geometryManifest.map(it=>it.label), ['底座','偏移方向']);
  assert.deepEqual(plan.geometryManifest[1].geometry.ends[1],arrow.ends[1]);
  assert.equal(plan.geometryManifest[0].cropOrigin.y,0);
  assert.ok(plan.geometryManifest[0].cropOrigin.height>=120);
});

test('alias suggestions rank exact, prefix, substring and ordered matches within a shape', () => {
  const history = {};
  for (const word of ['点胶头','胶水点','A胶点','胶点A','胶点B','胶点','胶点B']) rememberAlias(history,'circle',word);
  rememberAlias(history,'arrow','胶点箭头');
  assert.deepEqual(aliasSuggestions(history,'circle','胶点'), ['胶点','胶点B','胶点A','A胶点','胶水点']);
  assert.deepEqual(aliasSuggestions(history,'arrow',''),['胶点箭头']);
  assert.deepEqual(aliasSuggestions(history,'rect',''),[]);
});

test('editing a mark keeps its number, participates in undo and restores its alias history', () => {
  const store = new SessionStore();
  store.project.data.images = [{id:'one',name:'one.bmp'}];
  const a = store.addHumanMark('one',{kind:'circle',center:{x:4,y:6},r:2},'胶点A');
  store.moveHumanMark('one',a.id,{...a.geometry,r:3},'胶点B');
  const b = store.getHumanMarks('one')[0];
  assert.equal(b.number,a.number);
  assert.equal(b.id,a.id);
  assert.notEqual(b.uri,a.uri);
  store.undo(); assert.equal(store.getHumanMarks('one')[0].label,'胶点A');
  store.redo(); assert.equal(store.getHumanMarks('one')[0].geometry.r,3);
  const saved = JSON.parse(JSON.stringify(store.exportProjectSessionState()));
  const restored = new SessionStore();
  restored.project.data.images = [{id:'two',name:'one.bmp'}];
  restored.restoreProjectSessionState(saved);
  assert.equal(restored.getHumanMarks('two')[0].label,'胶点B');
  assert.deepEqual(new Set(aliasSuggestions(restored.project.data.markAliases,'circle','')),new Set(['胶点A','胶点B']));
});

test('circleThroughThreePoints solves non-collinear circles and rejects degenerate clicks', () => {
  const unit = circleThroughThreePoints({x: 100, y: 50}, {x: 120, y: 70}, {x: 100, y: 90});
  assert.ok(unit);
  assert.ok(Math.abs(unit.center.x - 100) < 1e-9);
  assert.ok(Math.abs(unit.center.y - 70) < 1e-9);
  assert.ok(Math.abs(unit.r - 20) < 1e-9);
  const rotated = circleThroughThreePoints(
    {x: 358 + 39 * Math.cos(0.4), y: 130 + 39 * Math.sin(0.4)},
    {x: 358 + 39 * Math.cos(2.5), y: 130 + 39 * Math.sin(2.5)},
    {x: 358 + 39 * Math.cos(4.7), y: 130 + 39 * Math.sin(4.7)},
  );
  assert.ok(rotated);
  assert.ok(Math.abs(rotated.center.x - 358) < 1e-9);
  assert.ok(Math.abs(rotated.center.y - 130) < 1e-9);
  assert.ok(Math.abs(rotated.r - 39) < 1e-9);
  assert.equal(circleThroughThreePoints({x: 10, y: 10}, {x: 20, y: 10}, {x: 30, y: 10}), null);
  assert.equal(circleThroughThreePoints({x: 10, y: 10}, {x: 10, y: 10}, {x: 20, y: 20}), null);
  assert.equal(circleThroughThreePoints({x: 0, y: 0}, {x: 100, y: 0}, {x: 50, y: 0.2}), null);
});
