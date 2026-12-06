import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutFlowchart} from '../src/v2/tui-flowchart.js';

const node = (id, kind = 'procedure') => ({id, kind, title:id});
const edge = (from, to) => ({from, to});
const wire = (layout, from, to) => layout.wires.find(w => w.from.node.id === from && w.to.node.id === to);

function checkGeometry({items, wires, bounds}) {
  for (const w of wires) {
    assert.ok(w.points.length >= 2);
    for (const [i,p] of w.points.entries()) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= bounds.x && p.x <= bounds.x+bounds.w &&
        p.y >= bounds.y && p.y <= bounds.y+bounds.h);
      if (!i) continue;
      const a = w.points[i-1];
      assert.ok(a.x === p.x || a.y === p.y);
      for (const n of items) {
        if (n === w.from || n === w.to) continue;
        assert.ok(Math.max(a.x,p.x) <= n.x-n.w/2 || Math.min(a.x,p.x) >= n.x+n.w/2 ||
          Math.max(a.y,p.y) <= n.y-n.h/2 || Math.min(a.y,p.y) >= n.y+n.h/2,
        `${w.from.node.id} → ${w.to.node.id} crosses ${n.node.id}`);
      }
    }
    if (w.showLabel) {
      assert.ok(w.lx >= bounds.x && w.lx <= bounds.x+bounds.w && w.ly >= bounds.y && w.ly <= bounds.y+bounds.h);
    }
  }
}

const inspection = count => {
  const results = Array.from({length:count}, (_, i) => node('结果'+i, 'category'));
  const nodes = [node('原图','source'), node('定位'), node('量测'), node('边界'), node('分类','decision'), node('故障','system-exit'), ...results];
  const edges = [edge('原图','定位'), edge('定位','量测'), edge('量测','边界'), edge('边界','分类'),
    edge('定位','边界'), edge('量测','分类'), ...results.map(n => edge('分类',n.id)), ...['定位','量测','边界'].map(id => edge(id,'故障'))];
  return {nodes, edges, layout:layoutFlowchart(nodes,edges)};
};

test('a wider result row never stretches the evidence detours or fault collector', () => {
  const four = inspection(4).layout, ten = inspection(10).layout;
  for (const layout of [four,ten]) {
    checkGeometry(layout);
    for (const [from,to] of [['原图','定位'], ['定位','量测'], ['量测','边界'], ['边界','分类']]) {
      const main = wire(layout,from,to);
      assert.equal(main.points.length,2);
      assert.equal(main.points[0].x,main.points[1].x);
      assert.notEqual(main.lx,main.points[0].x);
    }
    const branches = layout.wires.filter(w => w.from.node.kind === 'decision');
    for (const branch of branches) {
      assert.deepEqual(branch.points.slice(0,2),branches[0].points.slice(0,2));
      assert.equal(branch.points.at(-1).x,branch.to.x);
    }
    const faults = layout.wires.filter(w => w.fault);
    assert.equal(faults.filter(w => w.showLabel).length,1);
    assert.equal(new Set(faults.map(w => JSON.stringify(w.points.slice(-2)))).size,1);
  }
  for (const pair of [['量测','分类'], ['定位','边界'], ['定位','故障']]) {
    assert.deepEqual(wire(four,...pair).points,wire(ten,...pair).points);
  }
});

test('geometry is independent of execution and duplicate bindings; the hit stays on the correct edge', () => {
  const {nodes, edges, layout} = inspection(4);
  const executed = layoutFlowchart(nodes, [...edges, {...edges[4],executed:true}]);
  assert.deepEqual(executed.wires.map(w => [w.d,w.lx,w.ly]), layout.wires.map(w => [w.d,w.lx,w.ly]));
  assert.deepEqual(executed.wires.filter(w => w.executed).map(w => w.label), [layout.wires[4].label]);
});

test('parallel operators follow their predecessors; returns, self-loops and disconnected nodes stay visible', () => {
  const nodes = ['A','B','D','C','E','F','G'].map(id=>node(id));
  const edges = [['A','C'],['B','D'],['C','E'],['D','F'],['E','A'],['F','F']].map(([a,b])=>edge(a,b));
  const layout = layoutFlowchart(nodes,edges);
  checkGeometry(layout);
  assert.equal(layout.items.length,nodes.length);
  const first = wire(layout,'A','C'), second = wire(layout,'B','D');
  assert.equal(Math.sign(first.from.x-second.from.x), Math.sign(first.to.x-second.to.x));
  assert.ok(wire(layout,'E','A').from.rank > wire(layout,'E','A').to.rank);
  const loop = wire(layout,'F','F');
  assert.ok(loop.points.length >= 4);
  assert.notDeepEqual(loop.points[0],loop.points.at(-1));
});

test('layered meshes with interior dependencies leave every intervening card clear', () => {
  const nodes = Array.from({length:30},(_,i)=>node('n'+i));
  const edges = [];
  for (let i=0;i<25;i++) {
    edges.push(edge('n'+i,'n'+(i+5)));
    if (i%5<4) edges.push(edge('n'+i,'n'+(i+6)));
    if (i<17 && i%3===0) edges.push(edge('n'+i,'n'+(i+12)));
  }
  const layout = layoutFlowchart(nodes,edges);
  checkGeometry(layout);
  assert.equal(layout.wires.length,edges.length);
  assert.deepEqual(layoutFlowchart([],[]).wires,[]);
});

test('independent cross-column evidence links never share a horizontal run', () => {
  const nodes = ['A','B','C','D','E','F','G'].map(id => node(id));
  const edges = [['A','C'],['B','D'],['C','E'],['D','F'],['E','G'],['F','G'],['A','F'],['B','E']].map(([a,b])=>edge(a,b));
  const layout = layoutFlowchart(nodes,edges);
  checkGeometry(layout);
  const horizontal = w => w.points.slice(1).flatMap((b,i) => {
    const a=w.points[i];
    return a.y===b.y ? [{y:a.y, left:Math.min(a.x,b.x), right:Math.max(a.x,b.x)}] : [];
  });
  for (const a of horizontal(wire(layout,'A','F'))) {
    for (const b of horizontal(wire(layout,'B','E'))) {
      assert.ok(a.y!==b.y || Math.min(a.right,b.right) <= Math.max(a.left,b.left));
    }
  }
});
