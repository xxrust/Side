import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveWorkpieceExpected} from '../src/workpiece-expected-label.js';
import {sourceImageLabels} from '../src/source-image-labels.js';

function project(){
 const image={id:'img-1',name:'良品_01.bmp',sourceMeaning:{actor:'human',taskId:'import-1',relativePath:'良品/良品_01.bmp',fields:{category:'良品'}}};
 return {data:{images:[image],purposeScheme:{id:'scheme',classificationSpec:{id:'spec',categories:[{id:'GOOD',label:'良品',quality:'good'}]},execution:{referenceInputs:{}}},visualInquiry:{boards:[{projectSpaces:{sources:[{id:'source',imageIds:['img-1']}]}}]},datasetExecutions:[]},imageRecord(id){return this.data.images.find(image=>image.id===id);}};
}

test('human source category resolves as expected without applyLabels duplication',()=>{
 const p=project(),resolved=resolveWorkpieceExpected(p,{id:'unit-1',imageIds:['img-1']});
 assert.deepEqual(resolved.expected.categoryIds,['GOOD']);
 assert.equal(resolved.origin.kind,'image-source-meaning');
 const labels=sourceImageLabels(p,'img-1','source');
 assert.equal(labels.manual.status,'LABELLED');
 assert.deepEqual(labels.manual.categoryIds,['GOOD']);
});

test('human source category absent from the scheme is explicit mapping debt, not unlabelled data',()=>{
 const p=project();p.data.images[0].name='未焊_01.bmp';p.data.images[0].sourceMeaning.fields.category='未焊';
 const resolved=resolveWorkpieceExpected(p,{id:'unit-1',imageIds:['img-1']});
 assert.equal(resolved.expected,null);
 assert.equal(resolved.reason,'EXPECTED_SOURCE_LABEL_UNMAPPED');
 const labels=sourceImageLabels(p,'img-1','source');
 assert.equal(labels.manual.status,'NEEDS_MAPPING');
 assert.equal(labels.manual.text,'未焊');
});

test('a saved human defect classification feeds the same answer path as a category',()=>{
 const p=project(),image=p.data.images[0];
 p.data.purposeScheme.classificationSpec.categories.push({id:'UNWELDED',label:'未焊',quality:'bad'});
 image.sourceMeaning.fields={defectLabels:['未焊']};
 assert.deepEqual(resolveWorkpieceExpected(p,{id:'unit',imageIds:[image.id]}).expected.categoryIds,['UNWELDED']);
 assert.equal(sourceImageLabels(p,image.id,'source').manual.status,'LABELLED');
});

test('saved human quality answers resolve through unique quality without requiring duplicate expected data',()=>{
 const p=project(),image=p.data.images[0];image.sourceMeaning.fields={quality:'OK'};
 assert.deepEqual(resolveWorkpieceExpected(p,{id:'unit',imageIds:[image.id]}).expected.categoryIds,['GOOD']);
 p.data.purposeScheme.classificationSpec.categories.push({id:'OTHER_GOOD',label:'另一良品',quality:'good'});
 assert.equal(resolveWorkpieceExpected(p,{id:'unit',imageIds:[image.id]}).reason,'EXPECTED_SOURCE_LABEL_UNMAPPED');
});

test('uncovered and multiple human defect labels remain recorded answers without inventing a final category',()=>{
 const p=project(),image=p.data.images[0];image.sourceMeaning.fields={defectLabels:['未焊']};
 let answer=resolveWorkpieceExpected(p,{id:'unit',imageIds:[image.id]});
 assert.equal(answer.reason,'EXPECTED_SOURCE_LABEL_UNMAPPED');assert.deepEqual(answer.origin.labels,['未焊']);
 p.data.purposeScheme.classificationSpec.categories.push({id:'UNWELDED',label:'未焊',quality:'bad'});
 image.sourceMeaning.fields.defectLabels.push('良品');
 answer=resolveWorkpieceExpected(p,{id:'unit',imageIds:[image.id]});
 assert.equal(answer.expected,null);assert.equal(answer.reason,'EXPECTED_SOURCE_LABEL_UNMAPPED');
});

test('unconfirmed source labels and filenames never become human answers',()=>{
 const p=project(),image=p.data.images[0];image.sourceMeaning.actor='agent';
 assert.equal(resolveWorkpieceExpected(p,{id:'unit',imageIds:[image.id]}).expected,null);
 delete image.sourceMeaning;image.name='良品.bmp';
 assert.equal(resolveWorkpieceExpected(p,{id:'unit',imageIds:[image.id]}).expected,null);
});
