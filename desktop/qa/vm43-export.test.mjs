import {test} from 'node:test';
import assert from 'node:assert/strict';
import {vmExportPlan} from '../src/v2/vm-export-plan.js';

function fixture() {
  const nodes = ['gray','edge','angle','other'].map(id => ({id, code:'result={}', expected_outputs:[{id:'pixels', type:'image'}]}));
  nodes[2].inputs = {img:{nodeId:'gray',artifactId:'pixels'}};
  return {operatorGraph:{nodes,edges:[{from:'gray',to:'edge'},{from:'edge',to:'angle'},{from:'gray',to:'angle'}]},
    classificationSpec:{metrics:[{id:'ResultValid',type:'boolean'},{id:'Angle',type:'number'}]},
    metricBindings:[{nodeId:'angle',metric:'ResultValid',path:'validAngle'}, {nodeId:'angle',metric:'Angle',path:'deg'}]};
}

test('exports selected dependency closure once, with typed collision-free outputs', () => {
  const scheme = fixture();
  scheme.operatorGraph.nodes[3].language = 'rust';
  const plan = vmExportPlan(scheme, 'angle');
  assert.deepEqual(plan.nodes.map(n=>n.id), ['gray','edge','angle']);
  assert.deepEqual(plan.ports.map(p=>[p.port,p.vmType]), [['Value1','INT'],['Angle','FLOAT']]);
  assert.deepEqual(plan.unavailable, ['pixels']);
});

test('rejects unsupported dependencies and never drags in a downstream node', () => {
  const scheme = fixture();
  scheme.operatorGraph.nodes[1].language = 'rust';
  assert.throws(()=>vmExportPlan(scheme,'angle'),/edge/);
  assert.deepEqual(vmExportPlan(scheme,'gray').nodes.map(n=>n.id), ['gray']);
  delete scheme.operatorGraph.nodes[1].language;
  scheme.operatorGraph.edges.push({from:'angle',to:'gray'});
  assert.throws(()=>vmExportPlan(scheme,'angle'),/环/);
  scheme.execution = {referenceInputs:{fixture:'other'}};
  assert.throws(()=>vmExportPlan(scheme,'angle'),/参考图/);
});
