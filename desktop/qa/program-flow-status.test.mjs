import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProgramFlow} from '../src/program-flow.js';
function flowFor(run){return buildProgramFlow({data:{algorithmRuns:[run],purposeScheme:{operatorGraph:{nodes:[]}}}}).nodes;}
test('procedure steps inherit completed run status when trace omits item status',()=>{const run={runId:'run-ok',title:'歪斜与包含分析',status:'SUCCEEDED',result:{valid:false,code:'UNKNOWN'},procedureTrace:{schema:'agentcv-procedure-trace-1',nodes:[{instanceId:'objects#1',id:'objects',kind:'procedure',name:'歪斜算子'}]}};assert.equal(flowFor(run).find(n=>n.instanceId==='objects#1').status,'SUCCEEDED');});
test('procedure steps preserve failed outer run status when trace omits item status',()=>{const run={runId:'run-fault',title:'歪斜与包含分析',status:'FAILED',result:{valid:false,code:'FAULT'},procedureTrace:{schema:'agentcv-procedure-trace-1',nodes:[{instanceId:'objects#1',id:'objects',kind:'procedure',name:'歪斜算子'}]}};assert.equal(flowFor(run).find(n=>n.instanceId==='objects#1').status,'FAILED');});
