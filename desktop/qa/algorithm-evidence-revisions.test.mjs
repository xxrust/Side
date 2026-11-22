// These checks use the saved real Pi/OpenCV trial, never fabricated CV results.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Workspace} from '../src/workspace.js';
import {reviseAlgorithmEvidence,effectiveAlgorithmRun} from '../src/algorithm-evidence-revisions.js';
import {readAlgorithmRun,prepareAlgorithmRuns,compactAlgorithmRun} from '../src/algorithm-workspace.js';
const filename=new URL('../../OpenCV封面定位.agentcv.json',import.meta.url);
const available=fs.existsSync(filename);
const options={skip:!available};
function fixture(){const p=new Workspace();p.data=JSON.parse(fs.readFileSync(filename,'utf8'));return p;}
function nodeUpdate(run){const node=run.procedureTrace.nodes.find(node=>node.kind==='step');return {instanceId:node.instanceId,justification:structuredClone(node.justification)};}
test('real OpenCV explanations append atomically; original facts and text remain intact',options,()=>{
 const p=fixture(),run=p.data.algorithmRuns.at(-1),original=JSON.stringify(run),update=nodeUpdate(run);
 update.justification.tool.reason='本次只改善解说：先在两张真实原图中寻找可重复辨认的局部花纹，再比较对应位置；本修订没有新增任何实验。';
 const result=reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'让读者理解实际处理',nodes:[update]});
 assert.equal(result.revision,1);const {evidenceRevisions,...facts}=run;assert.equal(JSON.stringify(facts),original);
 assert.equal(effectiveAlgorithmRun(run).procedureTrace.nodes.find(n=>n.instanceId===update.instanceId).justification.tool.reason,update.justification.tool.reason);
 assert.equal(run.evidenceRevisions.length,1);assert.equal(p.dirty,true);
 assert.equal(JSON.parse(JSON.stringify(p.data)).algorithmRuns.at(-1).evidenceRevisions[0].nodes[0].instanceId,update.instanceId);
});
test('stale revisions and borrowed figures reject without altering actual run history',options,()=>{
 const p=fixture(),run=p.data.algorithmRuns.at(-1),update=nodeUpdate(run),before=JSON.stringify(p.data);
 assert.throws(()=>reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:1,reason:'stale',nodes:[update]}),/revision=0/);
 assert.equal(JSON.stringify(p.data),before);
 update.justification.tool.expectedEvidence[0].visuals=[{id:'nonexistent-image',caption:'不允许的外部图片'}];
 assert.throws(()=>reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'wrong binding',nodes:[update]}),e=>e.code==='ALGORITHM_EXPLANATION_REJECTED');
 assert.equal(JSON.stringify(p.data),before);
});
test('partial explanation rewrite cannot smuggle numeric results or change a gate',options,()=>{
 const p=fixture(),run=p.data.algorithmRuns.at(-1),update=nodeUpdate(run),before=JSON.stringify(run);
 update.outputs={inventedAccuracy:1};
 assert.throws(()=>reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'forbidden facts',nodes:[update]}),e=>e.code==='ALGORITHM_EXPLANATION_REJECTED');
 assert.equal(JSON.stringify(run),before);
});
test('historical missing images can be explained honestly but cannot gain evidence or a PASS',options,()=>{
 const p=fixture(),run=p.data.algorithmRuns[0],node=run.procedureTrace.nodes.find(n=>n.artifactIds.length===0),originalAudit=JSON.stringify(run.evidenceAudit);
 const reference={kind:'execution-status',allowed:['OK']};
 const justification={tool:{reason:'本步原意是在原图找局部花纹；当时未保存独立图，不能重建看到哪些点。',expectedEvidence:[]},parameters:Object.keys(node.parameters).map(name=>({name,source:node.parameterSources?.[name]||'agent-proposal',reason:'当时保存的设置；未保存独立比较，不能称为最优。',verification:reference})),boundaries:[{condition:'只知道程序执行结束；适用性未验证。',check:reference,onFailure:'UNKNOWN'}]};
 assert.throws(()=>reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'说明历史缺失',nodes:[{instanceId:node.instanceId,justification}]}),e=>e.code==='ALGORITHM_EXPLANATION_REJECTED');
 reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'说明历史缺失',nodes:[{instanceId:node.instanceId,justification,evidenceGap:'当时未保存本步图像或统计，无法回看；适用性仍未验证。'}]});
 const effective=effectiveAlgorithmRun(run);assert.match(effective.procedureTrace.nodes.find(n=>n.instanceId===node.instanceId).explanationEvidenceGap,/未保存/);assert.equal(JSON.stringify(effective.evidenceAudit),originalAudit);
});
test('inherited/default parameter notes persist without inventing a saved per-step parameter',options,()=>{
 const p=fixture(),run=p.data.algorithmRuns[0],node=run.procedureTrace.nodes.find(n=>Object.keys(n.parameters||{}).length===0),facts=JSON.stringify(run),note='本步没有独立保存参数，实际使用整段程序的设置及函数默认；不能把空对象解读成没有设置，也未记录独立参数比较。';
 reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'补足默认值说明',parameterNotes:'总设置另见保存的程序及参数；此修订只增加解说。',nodes:[{instanceId:node.instanceId,parameterNotes:note}]});
 const effective=effectiveAlgorithmRun(run),resolved=effective.procedureTrace.nodes.find(n=>n.instanceId===node.instanceId);
 assert.equal(resolved.explanationParameterNotes,note);assert.deepEqual(resolved.parameters,{});assert.match(effective.explanationParameterNotes,/总设置/);
 const {evidenceRevisions,...original}=run;assert.equal(JSON.stringify(original),facts);
 prepareAlgorithmRuns(JSON.parse(JSON.stringify(p.data)));
 const count=run.evidenceRevisions.length;
 assert.throws(()=>reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:count,reason:'too long',nodes:[{instanceId:node.instanceId,parameterNotes:'a'.repeat(8001)}]}),e=>e.code==='ALGORITHM_EXPLANATION_REJECTED');
 assert.equal(run.evidenceRevisions.length,count);
});
test('revising a real historical artifact-less step inherits its saved gap and survives reload',options,()=>{
 const p=fixture(),run=p.data.algorithmRuns[0],node=run.procedureTrace.nodes.find(n=>n.artifactIds.length===0),reference={kind:'execution-status',allowed:['OK']};
 const justification={tool:{reason:'本步寻找封面上可重复辨认的局部花纹，但当时未保存独立图。',expectedEvidence:[]},parameters:Object.keys(node.parameters).map(name=>({name,source:node.parameterSources?.[name]||'agent-proposal',reason:'沿用保存值，未记录独立比较。',verification:reference})),boundaries:[{condition:'只保存执行状态，适用性未验证。',check:reference,onFailure:'UNKNOWN'}]};
 assert.throws(()=>reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'first missing gap',nodes:[{instanceId:node.instanceId,justification}]}),e=>e.errors?.some(row=>row.hint?.includes('不得借用'))||JSON.stringify(e).includes('不得借用'));
 const gap='本步未保存独立产物，不得借下游结果补证明。';
 reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'initial honest explanation',nodes:[{instanceId:node.instanceId,justification,evidenceGap:gap}]});
 justification.tool.reason='封面花纹可作为比对线索；原记录未保存本步图，不能逐点核对效果。';
 reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:1,reason:'plain language polish',nodes:[{instanceId:node.instanceId,justification}]});
 assert.equal(run.evidenceRevisions[1].nodes[0].evidenceGap,gap);
 assert.equal(effectiveAlgorithmRun(run).procedureTrace.nodes.find(n=>n.instanceId===node.instanceId).explanationEvidenceGap,gap);
 prepareAlgorithmRuns(JSON.parse(JSON.stringify(p.data)));
 assert.equal(run.evidenceAudit.status,'DIAGNOSTIC_ONLY');
});

test('default compact get_algorithm_run metadata exposes saved parameter notes and evidence gaps',options,()=>{
 const p=fixture(),run=p.data.algorithmRuns[0],node=run.procedureTrace.nodes.find(n=>n.artifactIds.length===0),notes='本步继承程序与函数默认，未逐步保存参数；没有独立参数比较。',gap='当时未保存本步独立图像或统计，仍无法核对。';
 // Notes-only updates preserve actual history; saved gap describes the same real
 // absence checked by the historical gap test above.
 reviseAlgorithmEvidence(p,{run_id:run.runId,expected_revision:0,reason:'make inherited settings visible',nodes:[{instanceId:node.instanceId,parameterNotes:notes,evidenceGap:gap}]});
 const summary=compactAlgorithmRun(readAlgorithmRun(p,run.runId));
 const visible=summary.procedureTrace.nodes.find(n=>n.instanceId===node.instanceId);
 assert.equal(visible.explanationParameterNotes,notes);assert.equal(visible.explanationEvidenceGap,gap);
 assert.equal(visible.originalJustification,undefined);
 assert.deepEqual(visible.parameters,node.parameters);
});
