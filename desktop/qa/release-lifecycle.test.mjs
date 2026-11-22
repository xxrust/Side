// Contract fixtures deliberately do not claim real algorithm or field accuracy.
import test from 'node:test';
import assert from 'node:assert/strict';
import {project} from './understanding-fixture.mjs';
import {bindSchemeUnderstanding} from '../src/semantic-scheme.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';
import {recordUnderstandingObservation,reviewUnderstandingObservation} from '../src/semantic-observations.js';
import {releaseReadiness,prepareRelease,publishRelease,registerDeployment,recordFieldObservation,deploymentHealth,rollbackDeployment,validateReleaseWorkspace,currentReleaseState} from '../src/release-lifecycle.js';

const environment={python:{version:'3.13'},installedPackages:[{name:'numpy',version:'2.0'}]},draft={maxMissRate:0,maxFalseRejectRate:0,maxMismatchRate:0,maxFaultRate:0,maxCycleMs:1000,unitDescription:'QA单件',missingPolicy:'缺量走ng',faultPolicy:'停机',source:'QA作者的契约测试要求，不是产线规格'};
function fixture(){
 const p=project();p.data.images=[{id:'good',name:'good',width:32,height:32,contentSha256:'a'.repeat(64)},{id:'bad',name:'bad',width:32,height:32,contentSha256:'b'.repeat(64)}];
 p.purposeScheme.operatorGraph.nodes[0].expected_outputs.push({id:'overlay',type:'image',dataContract:{kind:'image',coordinates:{frame:{kind:'input',slot:'image'},unit:'px'}},meaning:{aboutIds:['lid','base'],role:'observation'}});p.data.purposeScheme=bindSchemeUnderstanding(p,p.purposeScheme);
 p.proposeAcceptance(draft);p.confirmAcceptance();p.assignAcceptanceSamples(p.data.images.map(i=>({imageId:i.id,partition:'acceptance',conditionIds:['shadow']})));
 const units=p.data.images.map(i=>({id:i.id,imageIds:[i.id],expected:{categoryIds:[i.id==='good'?'ok':'ng'],provenance:{type:'human',status:'confirmed',ref:'QA fixture labels'}}})),baseline=p.freezeAcceptanceBaseline({partition:'acceptance',units});
 const execution={id:'acceptance',baselineId:baseline.id,acceptanceAgreementId:p.data.acceptanceWorkspace.agreements[0].id,schemeFingerprint:schemeFingerprint(p.purposeScheme),schemeSnapshot:structuredClone(p.purposeScheme),status:'COMPLETED',retention:'durable-unit-records',units:units.map(u=>({unitId:u.id,imageIds:u.imageIds,schemeFingerprint:schemeFingerprint(p.purposeScheme),runIds:['qa-run'],evidenceReady:true,execution:{status:'COMPLETED'},result:{categoryId:u.expected.categoryIds[0]},regression:{expected:u.expected.categoryIds},cycleTiming:{includes:['durable-save'],totalMs:3},recordRef:{sha256:'c'.repeat(64),executionId:'acceptance',unitId:u.id}}))};p.data.datasetExecutions=[execution];
 p.data.algorithmRuns=[{runId:'qa-run',schemeNodeId:'measure',mode:'scheme',status:'SUCCEEDED',sourceBinding:{schemeFingerprint:schemeFingerprint(p.purposeScheme),images:[{imageId:'good',contentSha256:'a'.repeat(64)}]},artifacts:[{id:'overlay',type:'image',sha256:'d'.repeat(64)}]}];
 for(const aboutId of ['lid','base']){const o=recordUnderstandingObservation(p,{aboutId,kind:'visible',explanation:'QA契约测试的图像身份引用',limitations:'没有验证真实物体或现场精度',evidence:{kind:'artifact',runId:'qa-run',artifactId:'overlay'}});reviewUnderstandingObservation(p,o.id,{decision:'accepted',reason:'QA测试人类核对路径'});}
 return p;
}
function publish(p,name='QA发布'){const candidate=prepareRelease(p,{name,environment});return publishRelease(p,candidate.id,{environment});}
const device={scope:'triggerToOutput',maxMs:50,camera:'QA 相机识别',trigger:'QA 触发讯号',output:'QA PLC输出',faultAction:'停止放行',source:'QA设备契约，不是真实设备观测'},monitoring={windowSize:2,maxFaultRate:0,maxMissRate:0,maxFalseRejectRate:0};
test('release requires current reviewed meaning, held-out durable acceptance and real environment observation',()=>{
 const p=fixture();assert.equal(releaseReadiness(p,{environment}).ready,true);const before=JSON.stringify(p.data);
 assert.equal(releaseReadiness(p,{}).ready,false);assert.equal(JSON.stringify(p.data),before);
 p.data.datasetExecutions[0].status='RUNNING';assert.throws(()=>prepareRelease(p,{name:'too early',environment}),/核对/);p.data.datasetExecutions[0].status='COMPLETED';
 const release=publish(p);assert.equal(release.actor,'human');assert.equal(currentReleaseState(p).status,'PUBLISHED');validateReleaseWorkspace(JSON.parse(p.serialize()));
 assert.throws(()=>p.data.releaseWorkspace.releases[0].payload.scheme.operatorGraph.nodes[0].code='rewrite',TypeError);
});
test('stale environment or candidate cannot publish and inspection observations never become field timing',()=>{
 const p=fixture(),candidate=prepareRelease(p,{name:'环境锁定',environment});assert.throws(()=>publishRelease(p,candidate.id,{environment:{python:{version:'3.14'}}}),/已改变/);
 const r=publishRelease(p,candidate.id,{environment}),d=registerDeployment(p,{releaseId:r.id,target:'QA station',device,monitoring,environment});assert.equal(deploymentHealth(p,d.id).status,'NO_FIELD_DATA');
 assert.throws(()=>recordFieldObservation(p,{deploymentId:d.id,executionId:'acceptance',unitId:'good',totalMs:10,timingScope:'algorithm-only',measurementSource:'node duration',conditionIds:['shadow']}),/计时范围/);
});
test('real field records require explicit sources; exceedance and condition change raise distinct alerts',()=>{
 const p=fixture(),r=publish(p),d=registerDeployment(p,{releaseId:r.id,target:'QA station',device,monitoring,environment});
 recordFieldObservation(p,{deploymentId:d.id,executionId:'acceptance',unitId:'good',totalMs:51,timingScope:device.scope,measurementSource:'QA测试用来源字段；没有实际设备测量',conditionIds:['shadow'],conditionChange:'换了照明'});
 const health=deploymentHealth(p,d.id);assert.equal(health.status,'ATTENTION_REQUIRED');assert.ok(health.alerts.some(a=>a.code==='DEVICE_TIMING_EXCEEDED'));assert.ok(health.alerts.some(a=>a.code==='CONDITIONS_CHANGED'));assert.equal(health.samples,1);assert.throws(()=>recordFieldObservation(p,{deploymentId:d.id,executionId:'acceptance',unitId:'good',totalMs:1,timingScope:device.scope,measurementSource:'duplicate',conditionIds:['shadow']}),/已有/);
});
test('rollback refuses missing/stale definitions atomically and preserves prior field history',()=>{
 const p=fixture(),first=publish(p,'原版'),second=publish(p,'第二次发布相同方案'),deployment=registerDeployment(p,{releaseId:second.id,target:'QA station',device,monitoring,environment});
 const event=rollbackDeployment(p,{deploymentId:deployment.id,releaseId:first.id,reason:'QA回退流程',environment});assert.equal(event.fromReleaseId,second.id);assert.equal(event.toReleaseId,first.id);assert.equal(p.data.releaseWorkspace.deployments[0].status,'ROLLED_BACK_RECHECK_FIELD');
 const before=structuredClone(p.purposeScheme);assert.throws(()=>rollbackDeployment(p,{deploymentId:deployment.id,releaseId:first.id,reason:'环境不符',environment:{python:{version:'other'}}}),/环境/);assert.deepEqual(p.purposeScheme,before);
});
test('portable archive relocation preserves release identity while changed record bytes are rejected on reload',()=>{
 const p=fixture();publish(p);const saved=JSON.parse(p.serialize());
 for(const r of saved.releaseWorkspace.releases)for(const u of r.payload.acceptance.units)u.recordRef.root='/another-machine/verified.agentcv';
 validateReleaseWorkspace(saved);
 saved.releaseWorkspace.releases[0]=structuredClone(saved.releaseWorkspace.releases[0]);
 saved.releaseWorkspace.releases[0].payload.acceptance.units[0].recordRef.sha256='e'.repeat(64);
 assert.throws(()=>validateReleaseWorkspace(saved),/身份不一致/);
});
