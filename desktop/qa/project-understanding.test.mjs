import test from 'node:test';
import assert from 'node:assert/strict';
import {content,plan,project} from './understanding-fixture.mjs';
import {Workspace} from '../src/workspace.js';
import {understandingState,understandingMarkdown,validateUnderstandingState,understandingImpact} from '../src/project-understanding.js';
import {auditSchemeUnderstanding,bindSchemeUnderstanding} from '../src/semantic-scheme.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';
import {runDatasetScheme} from '../src/workpiece-runner.js';
import {executeUnderstandingTool} from '../src/agent-understanding-tools.js';

test('one shared understanding has readable prose, genuine review, immutable history and stale-proposal rejection',()=>{
 const p=new Workspace(),proposal=p.proposeUnderstanding(content(),{expectedRevision:0,reason:'先核对部件和含义'});
 assert.equal(understandingState(p).current,null);assert.equal(proposal.actor,'agent');
 p.confirmUnderstanding(proposal.id);const current=understandingState(p).current;assert.equal(current.actor,'human');assert.equal(current.content.quantities[0].state,'assumed');
 const document=understandingMarkdown(current.content);assert.match(document,/整件一起移动不算缺陷/);assert.match(document,/底座外边到盖板边缘/);assert.match(document,/目前的假设/);
 assert.throws(()=>current.content.objects[0].description='quiet rewrite',TypeError);
 const changed=content();changed.objects[0].description='改成整个外框';assert.throws(()=>p.proposeUnderstanding(changed,{expectedRevision:0,reason:'旧回合'}),/已改变/);
 validateUnderstandingState(JSON.parse(p.serialize()));p.undo();assert.equal(understandingState(p).revision,0);p.redo();assert.equal(understandingState(p).revision,1);
});
test('a changed physical meaning blocks the actual dispatch while preserving the old plan and records',async()=>{
 const p=project(),oldPlan=structuredClone(p.purposeScheme),oldBasis=schemeFingerprint(oldPlan),changed=content();changed.quantities[0].description='两个物体分别对齐后比较宽度差';
 const proposal=p.proposeUnderstanding(changed,{expectedRevision:1,reason:'改了量的含义'});p.confirmUnderstanding(proposal.id);
 assert.ok(auditSchemeUnderstanding(p,p.purposeScheme).errors.some(e=>e.code==='UNDERSTANDING_STALE'));let dispatched=0;
 await assert.rejects(()=>runDatasetScheme(p,()=>{dispatched++;}),/编译|方案|含义/);assert.equal(dispatched,0);assert.deepEqual(p.purposeScheme,oldPlan);assert.equal(schemeFingerprint(p.purposeScheme),oldBasis);
 p.data.purposeScheme=bindSchemeUnderstanding(p,p.purposeScheme);assert.equal(auditSchemeUnderstanding(p,p.purposeScheme).ok,true);assert.notEqual(schemeFingerprint(p.purposeScheme),oldBasis);
});
test('display renaming does not invalidate computational meaning and a wrong metric/object contract is rejected',()=>{
 const p=project(),renamed=content();renamed.objects[0].name='上盖';const q=p.proposeUnderstanding(renamed,{expectedRevision:1,reason:'只把名称换成常用词'});p.confirmUnderstanding(q.id);assert.equal(auditSchemeUnderstanding(p,p.purposeScheme).ok,true);
 const bad=structuredClone(p.purposeScheme);bad.metricBindings[0].quantityId='lid';assert.ok(auditSchemeUnderstanding(p,bad).errors.some(e=>e.code==='QUANTITY_BINDING_REQUIRED'));
 const units=structuredClone(p.purposeScheme);units.classificationSpec.metrics[0].unit='mm';assert.ok(auditSchemeUnderstanding(p,units).errors.some(e=>e.code==='QUANTITY_UNIT_MISMATCH'));
});
test('nested upstream contracts reject swapping equally typed contours of different objects',()=>{
 const p=project(),s=plan(),coordinates={frame:{kind:'input',slot:'image'},unit:'px'};
 s.operatorGraph.nodes.unshift({id:'locate',aboutIds:['lid'],code:'pass',expected_outputs:[{id:'curve',type:'evidence',dataContract:{kind:'contours',coordinates},meaning:{aboutIds:['lid'],role:'observation'}}]});s.operatorGraph.nodes[1].inputs={curve:{nodeId:'locate',artifactId:'curve',dataContract:{kind:'contours',coordinates},meaning:{aboutIds:['base'],role:'observation'}}};s.operatorGraph.edges=[{from:'locate',to:'measure'}];
 const candidate=bindSchemeUnderstanding(p,s);assert.ok(auditSchemeUnderstanding(p,candidate).errors.some(e=>e.code==='INPUT_MEANING_MISMATCH'));
});
test('agent tools can propose and explain but cannot sign human understanding or observations',async()=>{
 const p=project(),agent={p,ui:{refresh(){}}};const read=await executeUnderstandingTool(agent,'get_project_understanding',{});assert.equal(read.revision,1);assert.ok(read.document.includes('盖板'));
 await assert.rejects(()=>executeUnderstandingTool(agent,'confirm_project_understanding',{proposal_id:'anything'}),/未知/);
});
test('references, ownership cycles and malformed restored understanding fail before use',()=>{
 const p=new Workspace();for(const mutate of [c=>c.relations[0].subjectId='missing',c=>c.objects[0].parentId='lid',c=>c.quantities[0].sourceIds=['invented'],c=>c.conditions[0].aboutIds=['invented']]){const c=content();mutate(c);assert.throws(()=>p.proposeUnderstanding(c,{expectedRevision:0,reason:'invalid fixture'}));}
 const good=project(),saved=JSON.parse(good.serialize());saved.understanding.current.content.goal='quiet rewrite';assert.throws(()=>validateUnderstandingState(saved),/不一致/);
});
test('boolean classification metrics bind directly to physical quantities, defects or relations without dummy boolean flags',()=>{
 const p=project(),s=structuredClone(p.purposeScheme);
 s.classificationSpec.metrics.push({id:'isOut',type:'boolean'},{id:'isContained',type:'boolean'},{id:'isGapPositive',type:'boolean'});
 s.operatorGraph.nodes[0].aboutIds=[...new Set([...(s.operatorGraph.nodes[0].aboutIds||[]),'outside','inside','gap'])];
 s.metricBindings.push(
  {metric:'isOut',nodeId:'measure',path:'isOut',quantityId:'outside'},
  {metric:'isContained',nodeId:'measure',path:'isContained',quantityId:'inside'},
  {metric:'isGapPositive',nodeId:'measure',path:'isGapPositive',quantityId:'gap'}
 );
 const bound=bindSchemeUnderstanding(p,s);
 assert.equal(auditSchemeUnderstanding(p,bound,{required:true}).ok,true);
});
