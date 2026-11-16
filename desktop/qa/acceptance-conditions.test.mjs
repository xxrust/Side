import test from 'node:test';
import assert from 'node:assert/strict';
import {project,content} from './understanding-fixture.mjs';
import {conditionCoverage,freezeConditions,observedRateInterval} from '../src/acceptance-conditions.js';

test('condition membership is explicit and required conditions cannot be covered by unrelated samples',()=>{
 const p=project();p.data.images=[{id:'one',width:32,height:32,name:'one',contentSha256:'a'.repeat(64)}];
 assert.throws(()=>p.assignAcceptanceSample('one',{partition:'development',conditionIds:['guessed']}),/不存在/);
 p.assignAcceptanceSample('one',{partition:'development',conditionIds:[]});let baseline=p.freezeAcceptanceBaseline({partition:'development'});assert.equal(conditionCoverage(baseline,[])[0].status,'NO_SAMPLES');
 p.assignAcceptanceSample('one',{partition:'development',conditionIds:['shadow']});baseline=p.freezeAcceptanceBaseline({partition:'development'});assert.deepEqual(baseline.samples[0].conditionIds,['shadow']);assert.equal(conditionCoverage(baseline,[{unitId:'one',completed:true,expected:'ng',matched:true}])[0].status,'OBSERVED');
 const changed=content();changed.conditions[0].description='改成逆光條件';const proposal=p.proposeUnderstanding(changed,{expectedRevision:1,reason:'修正現場條件'});p.confirmUnderstanding(proposal.id);assert.throws(()=>p.baselineRunOptions(baseline.id),/契約|條件/);
});
test('zero observed misses retain statistical uncertainty and repeated runs do not change the sample denominator',()=>{
 const result=observedRateInterval(0,10);assert.equal(result.estimate,0);assert.ok(result.upper>.27&&result.upper<.28);assert.equal(result.total,10);assert.equal(observedRateInterval(0,0),null);assert.deepEqual(observedRateInterval(0,10),result);assert.ok(observedRateInterval(1,10).upper>result.upper);
});
