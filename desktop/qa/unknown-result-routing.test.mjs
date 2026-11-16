import test from 'node:test';
import assert from 'node:assert/strict';
import {nodeRunState} from '../src/workpiece-node-scheduler.js';
import {aggregatePurposeStates} from '../src/workpiece-lifecycle.js';
import {classifyWorkpiece} from '../src/classification-spec.js';

const spec={
  metrics:[{id:'width',type:'number',unit:'px',range:{min:0,max:100}}],
  categories:[{id:'unknown',label:'無法判定',quality:'undetermined'}],
  rules:[],coverage:{policy:'fallback',fallbackCategoryId:'unknown'},
  conflicts:{mode:'priority',priority:[]},aggregation:{mode:'priority',priority:['unknown']}
};

test('explicit measurement UNKNOWN completes normally and remains distinct from FAULT',()=>{
  const unknown={status:'SUCCEEDED',execution:{status:'COMPLETED'},result:{valid:false,code:'UNKNOWN',reason:'候選不足'}};
  assert.equal(nodeRunState(unknown),'UNKNOWN');
  assert.equal(nodeRunState({status:'FAILED',execution:{status:'FAULT'},result:{valid:false,code:'UNKNOWN'}}),'FAULT');
  const states=[{nodeId:'measure',status:'UNKNOWN',ownStatus:'UNKNOWN'}];
  const graph={nodes:[{id:'measure'}],edges:[]};
  const aggregate=aggregatePurposeStates(graph.nodes,states);
  assert.equal(aggregate.get('measure').status,'UNKNOWN');
  const result=classifyWorkpiece(spec,[{metric:'width',value:null,valid:false,status:'UNKNOWN'}]);
  assert.equal(result.valid,true);
  assert.equal(result.categoryId,'unknown');
  assert.equal(result.decisions[0].status,'UNKNOWN');
});
