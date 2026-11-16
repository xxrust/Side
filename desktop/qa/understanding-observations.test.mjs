import test from 'node:test';
import assert from 'node:assert/strict';
import {project,content} from './understanding-fixture.mjs';
import {recordUnderstandingObservation,observationStatus,reviewUnderstandingObservation} from '../src/semantic-observations.js';
import {validateUnderstandingState} from '../src/project-understanding.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';

function recorded(){const p=project(),image={id:'original',name:'fixture',width:32,height:32,sha256:'a'.repeat(64),contentSha256:'a'.repeat(64)};p.data.images=[image];p.data.activeId=image.id;p.data.algorithmRuns=[{runId:'run-one',schemeNodeId:'measure',mode:'scheme',status:'SUCCEEDED',sourceBinding:{schemeFingerprint:schemeFingerprint(p.purposeScheme),images:[{imageId:image.id,contentSha256:image.contentSha256}]},artifacts:[{id:'distance',type:'evidence',data:{value:1,unit:'px'}}]}];return p;}
const observation=()=>({aboutId:'gap',kind:'estimated',explanation:'這次輸出了一個間距，身份仍待對照。',limitations:'測試僅檢查來源身份，沒有驗證實體邊界。',evidence:{kind:'artifact',runId:'run-one',artifactId:'distance'}});
test('an observation binds the exact source and remains a hypothesis until human review',()=>{
 const p=recorded(),o=recordUnderstandingObservation(p,observation());assert.equal(observationStatus(p,o),'PENDING_REVIEW');assert.equal(o.evidence.images[0].sha256,'a'.repeat(64));
 const review=reviewUnderstandingObservation(p,o.id,{decision:'accepted',reason:'對照來源後接受這項有限觀察'});assert.equal(review.actor,'human');const saved=p.data.understanding.observations[0];assert.equal(observationStatus(p,saved),'REVIEWED');assert.equal(saved.kind,'estimated');assert.throws(()=>saved.evidence.images[0].sha256='fake',TypeError);
 validateUnderstandingState(JSON.parse(p.serialize()));
});
test('another plan, changed original and invented artifact cannot support a current observation',()=>{
 for(const change of [p=>p.data.algorithmRuns[0].sourceBinding.schemeFingerprint='other',p=>p.data.images[0].contentSha256='b'.repeat(64),p=>p.data.algorithmRuns[0].artifacts=[]]){const p=recorded();change(p);assert.throws(()=>recordUnderstandingObservation(p,observation()));assert.equal(p.data.understanding.observations.length,0);}
});
test('a human correction makes prior observations stale, retains their original evidence, and identifies downstream effects',()=>{
 const p=recorded(),o=recordUnderstandingObservation(p,observation()),changed=content();changed.objects[0].description='改成另一個物體';const proposal=p.proposeUnderstanding(changed,{expectedRevision:1,reason:'更正物體身份'});assert.deepEqual(proposal.impact.affectedNodeIds,['measure']);p.confirmUnderstanding(proposal.id);
 assert.equal(observationStatus(p,o),'STALE');assert.throws(()=>reviewUnderstandingObservation(p,o.id,{decision:'accepted',reason:'不能沿用'}),/已改變/);assert.equal(p.data.understanding.observations[0].evidence.runId,'run-one');
});
test('changing a loaded artifact invalidates its prior review without rewriting historical evidence',()=>{
 const p=recorded(),o=recordUnderstandingObservation(p,observation());reviewUnderstandingObservation(p,o.id,{decision:'accepted',reason:'QA核對原保存值'});
 const saved=p.data.understanding.observations[0],identity=saved.evidence.artifactFingerprint;p.data.algorithmRuns[0].artifacts[0].data.value=99;
 assert.equal(observationStatus(p,saved),'STALE');assert.equal(saved.evidence.artifactFingerprint,identity);assert.throws(()=>reviewUnderstandingObservation(p,o.id,{decision:'accepted',reason:'不能沿用已變更的產物'}),/已改變/);
});
