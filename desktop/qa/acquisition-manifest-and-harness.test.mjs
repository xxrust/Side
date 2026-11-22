import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {project,content} from './understanding-fixture.mjs';
import {Workspace} from '../src/workspace.js';
import {validateAcquisitionManifest,normalizeImageAcquisition,imageEvidenceDomain} from '../src/acquisition-manifest.js';
import {assessBaselineExecution} from '../src/project-acceptance.js';
import {bindSchemeUnderstanding} from '../src/semantic-scheme.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';
import {recordUnderstandingObservation,reviewUnderstandingObservation} from '../src/semantic-observations.js';
import {releaseReadiness} from '../src/release-lifecycle.js';
import {understandingMarkdown,validateUnderstandingContent} from '../src/project-understanding.js';
import {loadAgentProfile,saveAgentProfile} from '../scripts/agent-resources.mjs';
import {Agent} from '../src/agent.js';

const here=path.dirname(fileURLToPath(import.meta.url));
const repoRoot=path.resolve(here,'../..');
const scriptsDir=path.resolve(here,'../scripts');

test('acquisition-manifest-v1 contract Lid-Pkg example validates and attaches cleanly to Workspace images',async()=>{
  const contract=JSON.parse(await fs.readFile(path.join(repoRoot,'docs/contracts/acquisition-manifest-v1.json'),'utf8'));
  assert.equal(contract.schema,'agentcv-acquisition-manifest-contract-1');
  const validated=validateAcquisitionManifest(contract.lidPkgExample);
  assert.equal(validated.evidenceDomain,'blender_sim');
  assert.equal(validated.items[0].simulationGroundTruth.scope,'SIMULATION_ONLY_NOT_PRODUCTION_ACCEPTANCE');

  assert.throws(()=>normalizeImageAcquisition({
    evidenceDomain:'real_capture',
    simulationGroundTruth:{scope:'SIMULATION_ONLY_NOT_PRODUCTION_ACCEPTANCE',expectedCategory:'SKEW'}
  }),/blender_sim/);

  const p=new Workspace();
  const pngBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6pUAAAAASUVORK5CYII=','base64');
  const simSha=createHash('sha256').update(pngBytes).digest('hex');
  const dataURL='data:image/png;base64,'+pngBytes.toString('base64');
  const manifest=structuredClone(contract.lidPkgExample);
  manifest.items[0].sha256=simSha;
  p.data.images=[{
    id:'sim-1',
    name:'lid_pkg_sim_skew_001.png',
    width:1,
    height:1,
    objects:[],
    contentSha256:simSha,
    dataURL
  }];
  const imported=p.importAcquisitionManifest(manifest);
  assert.equal(imported.matched.length,1);
  assert.equal(imageEvidenceDomain(p.data.images[0]),'blender_sim');
  assert.equal(p.listImageRecords().items[0].acquisition.evidenceDomain,'blender_sim');

  const roundtrip=new Workspace();
  await roundtrip.load(JSON.parse(p.serialize()),async()=>({width:1,height:1,gray:new Uint8Array([255]),rgba:new Uint8ClampedArray([255,255,255,255]),sha256:'e'.repeat(64),contentSha256:simSha}));
  assert.equal(imageEvidenceDomain(roundtrip.data.images[0]),'blender_sim');
  assert.equal(roundtrip.data.acquisitionManifests.length,1);
});

test('ontology v2 supports refuted state, nuisanceFactors, observability, and rejects instance definitionScope',()=>{
  const c=content();
  c.sources.push({id:'sim',kind:'sim_spec',ref:'blender-lid-pkg-v1',text:'低角度环形光下盖板外边可见'});
  c.objects[0].definitionScope='project';
  c.objects[0].ontologyType='PhysicalObject';
  c.objects[0].observability={status:'visible',visualProxy:'盖板金属倒角亮边'};
  c.relations[0].qualifiers={coordinateFrame:'pkg-datum'};
  c.questions.push({id:'q-refuted',name:'是否需要深度学习',description:'传统几何边缘即可稳定定位',state:'refuted',aboutIds:['lid'],sourceIds:['sim']});
  c.nuisanceFactors=[{id:'glare',name:'金属倒角反光',description:'强反光不是外观缺陷，但可能干扰找边',state:'known',aboutIds:['lid'],sourceIds:['sim']}];
  validateUnderstandingContent(c);
  const md=understandingMarkdown(c);
  assert.match(md,/干扰因子/);
  assert.match(md,/已否定/);
  assert.match(md,/视觉代理量：盖板金属倒角亮边/);

  const bad=structuredClone(c);
  bad.objects[0].definitionScope='workpiece';
  assert.throws(()=>validateUnderstandingContent(bad),/定义作用域/);
});

test('Sim-to-Real gate: blender_sim passes development breakdown but blocks held-out acceptance and release',()=>{
  const p=project();
  p.data.images=[
    {id:'sim_ok',name:'sim_ok.png',width:32,height:32,contentSha256:'a'.repeat(64),acquisition:{evidenceDomain:'blender_sim'}},
    {id:'real_ng',name:'real_ng.png',width:32,height:32,contentSha256:'b'.repeat(64),acquisition:{evidenceDomain:'real_capture'}}
  ];
  p.purposeScheme.operatorGraph.nodes[0].expected_outputs.push({id:'overlay',type:'image',dataContract:{kind:'image',coordinates:{frame:{kind:'input',slot:'image'},unit:'px'}},meaning:{aboutIds:['lid','base'],role:'observation'}});
  p.data.purposeScheme=bindSchemeUnderstanding(p,p.purposeScheme);
  p.proposeAcceptance({maxMissRate:0,maxFalseRejectRate:0,maxMismatchRate:0,maxFaultRate:0,maxCycleMs:1000,unitDescription:'Lid-Pkg单件',missingPolicy:'缺量走ng',faultPolicy:'停机',source:'Sim-to-Real 契约测试'});
  p.confirmAcceptance();
  p.assignAcceptanceSamples(p.data.images.map(i=>({imageId:i.id,partition:'acceptance',conditionIds:['shadow']})));
  const units=p.data.images.map(i=>({id:i.id,imageIds:[i.id],expected:{categoryIds:[i.id==='sim_ok'?'ok':'ng'],provenance:{type:'human',status:'confirmed',ref:'QA labels'}}}));
  const baseline=p.freezeAcceptanceBaseline({partition:'acceptance',units});
  assert.equal(baseline.domainSummary.containsSimulation,true);
  assert.equal(baseline.domainSummary.counts.blender_sim,1);
  assert.equal(baseline.domainSummary.counts.real_capture,1);

  const execution={
    id:'acc-sim-mixed',
    baselineId:baseline.id,
    acceptanceAgreementId:p.data.acceptanceWorkspace.agreements[0].id,
    schemeFingerprint:schemeFingerprint(p.purposeScheme),
    schemeSnapshot:structuredClone(p.purposeScheme),
    status:'COMPLETED',
    retention:'durable-unit-records',
    units:units.map(u=>({unitId:u.id,imageIds:u.imageIds,schemeFingerprint:schemeFingerprint(p.purposeScheme),runIds:['qa-run'],evidenceReady:true,execution:{status:'COMPLETED'},result:{categoryId:u.expected.categoryIds[0]},regression:{expected:u.expected.categoryIds},cycleTiming:{includes:['durable-save'],totalMs:3},recordRef:{sha256:'c'.repeat(64),executionId:'acc-sim-mixed',unitId:u.id}}))
  };
  p.data.datasetExecutions=[execution];
  p.data.algorithmRuns=[{runId:'qa-run',schemeNodeId:'measure',mode:'scheme',status:'SUCCEEDED',sourceBinding:{schemeFingerprint:schemeFingerprint(p.purposeScheme),images:[{imageId:'real_ng',contentSha256:'b'.repeat(64)}]},artifacts:[{id:'overlay',type:'image',sha256:'d'.repeat(64)}]}];
  for(const aboutId of ['lid','base']){
    const o=recordUnderstandingObservation(p,{aboutId,kind:'visible',explanation:'QA 核对',limitations:'测试',evidence:{kind:'artifact',runId:'qa-run',artifactId:'overlay'}});
    reviewUnderstandingObservation(p,o.id,{decision:'accepted',reason:'核对通过'});
  }

  const assessment=assessBaselineExecution(p,'acc-sim-mixed');
  assert.equal(assessment.containsSimulation,true);
  assert.equal(assessment.domainBreakdown.blender_sim.total,1);
  assert.equal(assessment.domainBreakdown.real_capture.total,1);
  assert.equal(assessment.status,'FAIL');
  assert.ok(assessment.checks.some(c=>c.label==='仿真样本隔离'&&c.status==='FAIL'));

  const readiness=releaseReadiness(p,{environment:{python:{version:'3.13'},installedPackages:[{name:'numpy',version:'2.0'}]}});
  assert.equal(readiness.ready,false);
  assert.ok(readiness.errors.some(e=>e.code==='SIMULATION_DOMAIN_NOT_ALLOWED_FOR_RELEASE'));
});

test('Agent supports switching harness between pi, codex, and agy via profile and /harness command',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentcv-harness-switch-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const configPath=path.join(dir,'agent-profile.json');
  const initial=await loadAgentProfile({configPath});
  assert.deepEqual(initial.adapters.map(a=>a.id),['pi','codex','agy']);

  const savedAgy=await saveAgentProfile({...initial.config,adapter:'agy'},{configPath});
  assert.equal(savedAgy.activeAdapter.id,'agy');
  assert.equal((await loadAgentProfile({configPath})).activeAdapter.id,'agy');

  const switched=[];
  const p=new Workspace();
  const agent=new Agent(p,{
    page:()=>0,locked:()=>false,update(){},activity(){},reference:()=>null,settings(){},
    switchHarness:async target=>{switched.push(target);}
  });
  agent.runtime={activeAdapter:{id:'agy',name:'Antigravity CLI (agy · ACP)'}};
  assert.equal(await agent.command('/harness codex'),true);
  assert.deepEqual(switched,['codex']);
  assert.equal(await agent.command('/login'),true);
  assert.match(p.data.chat.at(-1).text,/agy acp --login/);
});

test('agent-host boots real agy harness via ACP stdio, exposes models, and completes MCP tool call roundtrip',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentcv-agy-live-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const configPath=path.join(dir,'agent-profile.json');
  const initial=await loadAgentProfile({configPath});
  await saveAgentProfile({...initial.config,adapter:'agy'},{configPath});

  const child=spawn(process.execPath,[path.join(scriptsDir,'agent-host.mjs')],{
    stdio:['pipe','pipe','pipe'],
    env:{
      ...process.env,
      AGENTCV_AGENT_CONFIG:configPath,
      AGENTCV_AGY_STATE_DIR:path.join(dir,'agy-sessions'),
      AGENTCV_DEFAULT_ADAPTER:'agy',
      AGENTCV_AUTONOMOUS:'1'
    }
  });
  t.after(()=>{try{child.kill('SIGTERM');}catch{}});
  const lines=createInterface({input:child.stdout});
  const events=[];
  const send=msg=>child.stdin.write(JSON.stringify(msg)+'\n');

  let readyEvent=null,modelChanged=false,toolRequested=null,textOut='',turnEnded=false;
  const done=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('agy-bridge live test timed out; events='+JSON.stringify(events.map(e=>e.type)))),45000);
    lines.on('line',line=>{
      if(!line.trim())return;
      const ev=JSON.parse(line);
      events.push(ev);
      if(ev.type==='fatal'){clearTimeout(timer);reject(Error('agy fatal: '+ev.error));return;}
      if(ev.type==='ready'){
        readyEvent=ev;
        const flash=ev.models.find(m=>m.id==='gemini-3.8-flash-low')||ev.models[0];
        send({type:'set_model',id:'m1',provider:'agy',modelId:flash.id});
      }else if(ev.type==='model_changed'&&ev.id==='m1'){
        modelChanged=true;
        send({type:'prompt',id:'t1',thread_id:'live-test',message:'Call the get_project_understanding tool once, then reply with only the goal text returned by the tool.'});
      }else if(ev.type==='tool_request'){
        toolRequested=ev.name;
        send({type:'tool_response',id:ev.id,result:{revision:1,current:{content:{goal:'LID_PKG_AGY_HARNESS_OK'}}}});
      }else if(ev.type==='text_delta'){
        textOut+=ev.delta;
      }else if(ev.type==='turn_end'&&ev.turn==='t1'){
        turnEnded=true;
        clearTimeout(timer);
        resolve();
      }
    });
  });

  await done;
  assert.equal(readyEvent?.runtime?.activeAdapter?.id,'agy');
  assert.ok(Array.isArray(readyEvent?.models)&&readyEvent.models.length>0);
  assert.equal(modelChanged,true);
  assert.equal(toolRequested,'get_project_understanding');
  assert.equal(turnEnded,true);
  assert.match(textOut,/LID_PKG_AGY_HARNESS_OK/);
});
