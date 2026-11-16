import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createClassificationMetrics,updateClassificationMetrics,finalizeClassificationMetrics} from '../src/classification-metrics.js';
import {projectStatistics} from '../src/project-statistics-model.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';
import {renderClassificationStatistics} from '../src/classification-statistics-view.js';
const {JSDOM}=createRequire(import.meta.url)('../../qa/node_modules/jsdom');
const categories=[{id:'GOOD',label:'良品',quality:'good'}];
const origin={kind:'image-source-meaning',actor:'human',label:'未焊',stored:{actor:'human',fields:{category:'未焊'}}};
function record(status='UNMAPPED',source=origin){return {execution:{status:'COMPLETED'},result:{valid:true,categoryIds:['GOOD']},regression:{status,reason:'EXPECTED_SOURCE_LABEL_UNMAPPED',labelSource:structuredClone(source)}};}

test('16 human-classified pieces stay labelled when the scheme has no matching category',()=>{
 const metrics=createClassificationMetrics(categories);
 for(let i=0;i<16;i++)updateClassificationMetrics(metrics,record());
 finalizeClassificationMetrics(metrics);
 assert.equal(metrics.labelled,16);assert.equal(metrics.unlabelled,0);assert.equal(metrics.unmapped,16);
 assert.equal(metrics.unavailable,16);assert.equal(metrics.completedCases,0);assert.equal(metrics.coverage.ratio,0);
 assert.equal(metrics.perCategory.GOOD.recall,null);assert.equal(metrics.matched,0);
 const dom=new JSDOM();try{
  const view=renderClassificationStatistics({execution:{processed:16,counts:{regression:metrics}},spec:{categories},document:dom.window.document});
  assert.match(view.textContent,/已標註但未對應方案分類 16/);assert.match(view.textContent,/未標註 0/);assert.doesNotMatch(view.textContent,/未標註 16/);
 }finally{dom.window.close();}
});

test('project totals count saved human answers independently of the executable category mapping',()=>{
 const purposeScheme={id:'scheme',classificationSpec:{categories}},units=Array.from({length:16},(_,i)=>({unitId:'unit-'+i,imageIds:['image-'+i],execution:'COMPLETED',categoryId:'GOOD',regression:i%2?'UNMAPPED':'UNLABELLED',regressionReason:'EXPECTED_SOURCE_LABEL_UNMAPPED',expectedLabelSource:structuredClone(origin)}));
 const data={purposeScheme,images:units.map((u,i)=>({id:u.imageIds[0],name:'part-'+i})),datasetExecutions:[{id:'execution',schemeFingerprint:schemeFingerprint(purposeScheme),units}]},before=JSON.stringify(data);
 const model=projectStatistics({data});
 assert.equal(model.labelled.length,16);assert.equal(model.unmapped,16);assert.equal(model.unlabelled,0);assert.equal(model.usable.length,0);assert.equal(model.anomalies.length,16);
 assert.equal(JSON.stringify(data),before,'reading statistics must not rewrite historical executions');
 // A later image annotation does not turn an earlier missing answer into a saved one.
 data.datasetExecutions[0].units.push({unitId:'unlabelled',imageIds:['later-marked'],execution:'COMPLETED',categoryId:'GOOD',regression:'UNLABELLED',expectedLabelSource:{kind:'image-expected'}});
 data.images.push({id:'later-marked',sourceMeaning:{actor:'human',fields:{category:'未焊'}}});
 const after=projectStatistics({data});assert.equal(after.labelled.length,16);assert.equal(after.unlabelled,1);
});

test('unmapped answers do not inflate confusion counts and non-human labels remain excluded',()=>{
 const metrics=createClassificationMetrics(categories);
 updateClassificationMetrics(metrics,{execution:{status:'COMPLETED'},result:{valid:true,categoryIds:['GOOD']},regression:{status:'MATCH',expected:['GOOD']}});
 updateClassificationMetrics(metrics,record('UNLABELLED'));
 updateClassificationMetrics(metrics,record('UNLABELLED',{...origin,actor:'agent'}));
 updateClassificationMetrics(metrics,record('UNLABELLED',{kind:'image-expected'}));
 finalizeClassificationMetrics(metrics);
 assert.equal(metrics.labelled,2);assert.equal(metrics.unmapped,1);assert.equal(metrics.unlabelled,2);
 assert.equal(metrics.matched,1);assert.equal(metrics.perCategory.GOOD.TP,1);assert.equal(metrics.perCategory.GOOD.TN,0);assert.equal(metrics.coverage.ratio,.5);
});
