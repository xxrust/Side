import test from 'node:test';
import assert from 'node:assert/strict';
import {project} from './understanding-fixture.mjs';
import {schemeFingerprint} from '../src/purpose-compiler.js';
import {recordEngineeringExperience,reviewEngineeringExperience,importEngineeringExperience,experienceApplicability,validateExperience,validateProjectExperience} from '../src/engineering-experience.js';
import {createEngineeringExperienceLibrary} from '../src/engineering-experience-library.js';

function fixture(){
 const p=project();p.data.images=[{id:'one',name:'first',width:32,height:32,contentSha256:'a'.repeat(64)},{id:'two',name:'second',width:32,height:32,contentSha256:'b'.repeat(64)}];
 p.assignAcceptanceSamples(p.data.images.map(i=>({imageId:i.id,partition:'development',conditionIds:['shadow']})));const baseline=p.freezeAcceptanceBaseline({partition:'development'});
 const scheme=structuredClone(p.purposeScheme),other=structuredClone(scheme);other.operatorGraph.nodes[0].parameters.searchBand=5;
 const execution=(id,s)=>({id,baselineId:baseline.id,status:'COMPLETED',schemeFingerprint:schemeFingerprint(s),schemeSnapshot:s,units:p.data.images.map(i=>({unitId:i.id,execution:{status:'COMPLETED'},result:{categoryId:'ok'},cycleTiming:{includes:['durable-save'],totalMs:1}}))});
 p.data.datasetExecutions=[execution('before',scheme),execution('after',other)];return p;
}
const input=()=>({beforeId:'before',afterId:'after',name:'阴影下先核对物体身份',method:'分开定位盖板和底座，再比较相对间距。',lesson:'不要把同一条外边当成两个物体的边。',limits:'QA 比较资料仅验证经验来源与采用流程；不是算法准确率验证。',proposal:'needs-more-data',counterexampleUnitIds:['one']});
test('experience derives its comparison and source from frozen executions and never invents an acceptance result',()=>{
 const p=fixture(),entry=recordEngineeringExperience(p,input());assert.equal(entry.source.baselineId,p.data.acceptanceWorkspace.baselines[0].id);assert.equal(entry.source.samples.length,2);assert.equal(entry.comparison.after.status,'INCOMPLETE');assert.equal(entry.evidenceScope,'historical-only');assert.equal(entry.review,null);assert.equal(entry.programs.after.operatorGraph.nodes[0].parameters.searchBand,5);
 assert.throws(()=>recordEngineeringExperience(p,{...input(),counterexampleUnitIds:['invented']}),/反例/);const saved=JSON.parse(p.serialize());validateProjectExperience(saved);
 const corrupt=structuredClone(entry);corrupt.programs.after.operatorGraph.nodes[0].code='different';assert.throws(()=>validateExperience(corrupt),/身份不一致/);
});
test('only reviewed experience can be referenced and doing so cannot alter current plan, labels or acceptance',()=>{
 const p=fixture(),entry=recordEngineeringExperience(p,input());assert.throws(()=>importEngineeringExperience(p,entry),/核对/);reviewEngineeringExperience(p,entry.id,{decision:'adopted',reason:'保留有限的历史观察'});const reviewed=p.data.engineeringExperience.records[0],before=structuredClone({scheme:p.purposeScheme,images:p.data.images,acceptance:p.data.acceptanceWorkspace});
 const referenced=importEngineeringExperience(p,reviewed,{libraryId:'example'});assert.equal(referenced.status,'REFERENCE_ONLY');assert.deepEqual({scheme:p.purposeScheme,images:p.data.images,acceptance:p.data.acceptanceWorkspace},before);assert.equal(experienceApplicability(p,reviewed).conditions[0].status,'SAME_DESCRIPTION');
});
test('native library client forwards the complete reviewed record and surfaces storage errors',async()=>{
 const p=fixture(),entry=recordEngineeringExperience(p,input()),calls=[],library=createEngineeringExperienceLibrary({invoke:async(name,args)=>{calls.push({name,args});if(name==='engineering_library_get')throw Error('hash mismatch');return {id:'stored'};}});
 await assert.rejects(()=>library.save(entry),/核对/);reviewEngineeringExperience(p,entry.id,{decision:'adopted',reason:'已核对条件和限制'});await library.save(p.data.engineeringExperience.records[0]);assert.equal(calls[0].name,'engineering_library_save');assert.equal(calls[0].args.request.entry.evidenceScope,'historical-only');await assert.rejects(()=>library.get('experience-'+'a'.repeat(64)),/hash mismatch/);
});
