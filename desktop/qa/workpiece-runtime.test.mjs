import {sealProjectExecutionFacts} from '../src/execution-facts.js';
import {flowExecutionRequest,flowExecutionSelection} from '../src/flow-node-contract.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {Workspace} from '../src/workspace.js';
import {Agent} from '../src/agent.js';
import {decodeBenchmarkImage as decodeWithPython} from '../scripts/agentcv-benchmark-batch.mjs';
import {compileScheme} from '../src/purpose-compiler.js';
import {runDatasetScheme} from '../src/algorithm-workspace.js';
import {readAgentAlgorithmRun,readAgentInspectionImage} from '../src/agent-run-reader.js';
import {compileClassificationSpec,classifyWorkpiece} from '../src/classification-spec.js';
import {isImmutableJson} from '../src/json-snapshot.js';
const root=fileURLToPath(new URL('..',import.meta.url)),temp=await fs.mkdtemp(path.join(os.tmpdir(),'agentcv-workpiece-'));
const python=process.env.AGENTCV_PYTHON||path.join(root,'runtime/python/bin/python3');

test('first input starts before checkpoint and setup failure releases leases and batch lock',async()=>{
 const p=await project(),units=[{id:'first',imageIds:[p.data.images[0].id]}];
 const checkpoint=p.checkpoint,ensure=p.ensureImagePixels;let reads=0,dispatches=0;
 p.ensureImagePixels=function(id){reads++;return ensure.call(this,id);};
 p.checkpoint=()=>{assert.ok(reads>0);throw Error('injected checkpoint failure');};
 await assert.rejects(runDatasetScheme(p,()=>{dispatches++;},{units,prefetchInputs:true}),/injected checkpoint failure/);
 assert.equal(dispatches,0);assert.equal(p.imageStore.leases.size,0);
 p.checkpoint=checkpoint;
 const result=await runDatasetScheme(p,execute,{units,prefetchInputs:true});
 assert.equal(result.execution.status,'COMPLETED');assert.equal(result.execution.processed,1);
 assert.equal(p.imageStore.leases.size,0);
});

for(const restored of [false,true])test(`resumed real inspections preserve immutable prior units and undo (restored=${restored})`,async()=>{
 const p=await project(),units=p.data.images.map((image,index)=>({id:'resume-'+index,imageIds:[image.id]}));
 const controller=new AbortController(),saveUnitResult=async payload=>({recordRef:{executionId:payload.executionId,unitId:payload.unit.id}});
 const first=await runDatasetScheme(p,execute,{units,signal:controller.signal,saveUnitResult,onProgress:progress=>{if(progress.processed===1)controller.abort();}});
 assert.equal(first.execution.status,'CANCELLED');assert.equal(first.execution.processed,1);
 if(restored)sealProjectExecutionFacts(p.data);
 const prior=p.data.datasetExecutions.at(-1),unit=prior.units[0],before=JSON.stringify(prior);
 assert.ok(isImmutableJson(unit));assert.throws(()=>unit.imageIds.push('forged'),TypeError);
 const resumed=await runDatasetScheme(p,execute,{units,resumeExecutionId:prior.id,saveUnitResult});
 const current=p.data.datasetExecutions.at(-1);
 assert.equal(resumed.execution.status,'COMPLETED');assert.equal(current.processed,2);assert.equal(current.units.length,2);
 assert.notEqual(current,prior);assert.notEqual(current.counts,prior.counts);assert.equal(JSON.stringify(prior),before);
 assert.equal(current.units[0],unit);assert.ok(current.units.every(isImmutableJson));
 resumed.execution.units[0].imageIds[0]='editable-read';assert.notEqual(unit.imageIds[0],'editable-read');
 p.undo();assert.equal(JSON.stringify(p.data.datasetExecutions.at(-1)),before);assert.equal(p.data.datasetExecutions.at(-1).units[0],unit);
 p.redo();assert.equal(p.data.datasetExecutions.at(-1).processed,2);assert.equal(p.data.datasetExecutions.at(-1).units.length,2);
});
const decodeBenchmarkImage=value=>decodeWithPython(value,{python});
const category=(id,quality)=>({id,label:id,quality});
function spec(){return {schema:'agentcv-classification-spec-1',id:'pixel-width-grades',provenance:[{type:'human',ref:'qa/workpiece-runtime.test.mjs: explicitly authored pixel-width grading rule; not detector accuracy',status:'confirmed'}],categories:[category('small','good'),category('large','good'),category('outside','bad'),category('missing','bad')],metrics:[{id:'width',unit:'px',range:{min:0,max:1000}}],rules:[{id:'small',categoryId:'small',when:{metric:'width',interval:{min:0,max:400,includeMin:true,includeMax:false}}},{id:'large',categoryId:'large',when:{metric:'width',interval:{min:400,max:600,includeMin:true,includeMax:true}}},{id:'outside',categoryId:'outside',when:{metric:'width',interval:{min:600,max:1000,includeMin:false,includeMax:true}}}],coverage:{policy:'exhaustive'},missing:{NOT_FOUND:'missing',MISSING:'missing',SKIPPED:'missing'},conflicts:{mode:'priority',priority:['small','large','outside']},aggregation:{mode:'all-good'},fault:{exit:'FAULT'}};}
const evidence={kind:'artifact',type:'evidence',id:'measurement'};
const rationale={tool:{reason:'本测试直接观察原文件像素宽度，不推测实际工件尺寸。',expectedEvidence:[evidence]},parameters:[],boundaries:[{condition:'本规则只适用于此明示的影像宽度分档，不能用来推定物理尺寸。',check:evidence,onFailure:'UNKNOWN'}]};
function plan(code='save_json("measurement",{"width":int(image.shape[1])})\nresult={"valid":True,"width":int(image.shape[1])}') {return {id:'actual-width-plan',execution:{unit:'workpiece',inputSlots:[{id:'image',required:true}]},classificationSpec:spec(),operatorGraph:{nodes:[{id:'measure',title:'读取单件影像像素尺寸',code,parameters:{},expected_outputs:[{id:'measurement',type:'evidence'}],justification:rationale}],edges:[]},metricBindings:[{metric:'width',nodeId:'measure',path:'width'}]};}
async function project(){const p=new Workspace();for(const name of ['box.png','box_in_scene.png'])await p.addImages([{name,dataUrl:'data:image/png;base64,'+(await fs.readFile(path.join(root,'../research/opencv-traditional-10-2026-10-25/assets',name))).toString('base64')}],decodeBenchmarkImage);p.data.purposeScheme=plan();return p;}
async function execute(request){const directory=await fs.mkdtemp(path.join(temp,'run-'));await fs.writeFile(path.join(directory,'request.json'),JSON.stringify({...request,runId:randomUUID()}));return new Promise((resolve,reject)=>{const child=spawn(python,[path.join(root,'scripts/cv-runtime.py'),'--run',path.join(directory,'request.json'),directory],{windowsHide:true,env:{...process.env,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1'}});let err='';child.stderr.on('data',x=>err+=x);child.on('error',reject);child.on('close',async code=>{try{if(code)throw Error(err);resolve(JSON.parse(await fs.readFile(path.join(directory,'result.json'),'utf8')));}catch(e){reject(e)}});});}
test('classification intervals include explicit endpoint, multigrade good and no fictitious UNKNOWN',()=>{const s=spec();assert.equal(compileClassificationSpec(s).ok,true);for(const [value,expected]of [[399,'small'],[400,'large'],[600,'large'],[601,'outside']])assert.deepEqual(classifyWorkpiece(s,[{metric:'width',value,valid:true}]).categoryIds,[expected]);assert.equal(classifyWorkpiece(s,[{metric:'width',value:400,valid:true}]).quality,'good');assert.deepEqual(classifyWorkpiece(s,[{metric:'width',valid:false,status:'NOT_FOUND'}]).categoryIds,['missing']);assert.equal(classifyWorkpiece(s,[],{faults:[{reason:'injected crash'}]}).status,'FAULT');assert.deepEqual(classifyWorkpiece(s,[],{faults:[{}]}).categoryIds,[]);});
test('compile rejects declared categories without any reachable rule or fallback exit',()=>{const s=spec();s.categories.push(category('unweld','bad'));const c=compileClassificationSpec(s);assert.equal(c.ok,false);assert.ok(c.errors.some(e=>e.code==='CLASSIFICATION_CATEGORY_NO_EXIT'&&e.path.endsWith('.unweld')));});
test('compile asks concrete questions for gap, missing mapping, inferred source and depth >3',()=>{const s=plan();s.classificationSpec.rules[1].when.interval.includeMin=false;delete s.classificationSpec.missing.NOT_FOUND;s.classificationSpec.provenance=[{type:'agent-inference',ref:'guess',status:'confirmed'}];const base=s.operatorGraph.nodes[0];s.operatorGraph.nodes.push(...['two','three','four'].map((id,i)=>({...base,id,parentId:i===0?'measure':['two','three'][i-1]})));const c=compileScheme(s);assert.equal(c.ok,false);for(const code of ['CLASSIFICATION_RANGE_GAP','CLASSIFICATION_MISSING_MAPPING','CLASSIFICATION_SOURCE_INVALID','NODE_DEPTH_EXCEEDED'])assert.ok(c.errors.some(e=>e.code===code),code);assert.ok(c.questions.length>=4);});
test('one compile, actual OpenCV pixels, sequential workpieces and durable receipts keep only last artifact set',async()=>{const p=await project();p.data.purposeScheme.execution.timingRequirement={maxUnitMs:250,provenance:{type:'human',status:'confirmed',ref:'Explicit QA timing snapshot, not a production target'}};const units=p.data.images.map((image,i)=>({id:'part-'+i,imageIds:[image.id],expected:{categoryIds:[i?'large':'small'],provenance:{type:'human',status:'confirmed',ref:'explicit test expectation for actual source dimensions'}}})),saved=[],dispatched=[];const outcome=await runDatasetScheme(p,request=>{dispatched.push(request);return execute(request);},{units,saveUnitResult:async payload=>{saved.push(payload);await fs.writeFile(path.join(temp,payload.unit.id+'.json'),JSON.stringify(payload));return {recordRef:{unitId:payload.unit.id,executionId:payload.executionId}};}});assert.deepEqual(outcome.execution.timingRequirement,p.data.purposeScheme.execution.timingRequirement);assert.equal(dispatched.length,2);assert.ok(dispatched.every(r=>r.images.length===1));assert.deepEqual(saved.map(p=>p.record.result.categoryIds),[['small'],['large']]);assert.equal(outcome.execution.counts.regression.matched,2);assert.equal(outcome.execution.counts.execution.FAULT,0);assert.equal(p.data.algorithmRuns.length,1);assert.equal(outcome.execution.units.length,2);assert.ok(saved.every(p=>p.record.timing.totalMs>0&&p.runs[0].timing.hostExecutionMs>0&&p.runs[0].execution.status==='COMPLETED'));assert.ok(saved[0].context.scheme);assert.equal(saved[1].context.scheme,undefined);assert.equal(outcome.acceptance,null);});
test('Agent whole-scheme shortcut executes only the selected real workpiece, not the whole source',async()=>{
 const p=await project();await p.selectImage(p.data.images[0].id);const active=p.image.id;let dispatched=0;
 const a=new Agent(p,{locked:()=>false,refresh(){},runPurposeScheme:options=>{
  assert.equal(options.units.length,1);assert.deepEqual(options.units[0].imageIds,[active]);
  return runDatasetScheme(p,request=>{dispatched++;return execute(request);},options);
 }});
 const result=await a.execute('run_purpose_scheme',{});
 assert.equal(dispatched,1);assert.equal(result.execution.total,1);assert.equal(result.execution.processed,1);
 assert.deepEqual(result.execution.units[0].imageIds,[active]);assert.equal(p.image.id,active);
});
test('Agent reads archived real Python data and one image without restoring old runs or changing selection',async()=>{
 const p=await project();
 p.data.purposeScheme=plan('save_json("measurement",{"width":int(image.shape[1]),"columnMeans":np.mean(gray,axis=0).tolist()})\nsave_image("preview",image)\nresult={"valid":True,"width":int(image.shape[1])}');
 p.data.purposeScheme.operatorGraph.nodes[0].expected_outputs.push({id:'preview',type:'image'});
 const result=await runDatasetScheme(p,execute,{artifactMode:'references',saveUnitResult:async product=>{
  const file=path.join(temp,'archive-'+product.unit.id+'.json');await fs.writeFile(file,JSON.stringify(product));
  return {recordRef:{file,unitId:product.unit.id,executionId:product.executionId}};
 }});
 const unit=result.execution.units[0],args={run_id:unit.runIds[0]},reference=unit.recordRef,selected=p.image.id,snapshot=()=>createHash('sha256').update(JSON.stringify(p.data)).digest('hex'),before=snapshot();let reads=0,pixelReads=0;
 const records={read:async ref=>{reads++;return JSON.parse(await fs.readFile(ref.file,'utf8'));},artifact:async ref=>{
  pixelReads++;const saved=JSON.parse(await fs.readFile(ref.file,'utf8')),artifact=saved.runs.find(r=>r.runId===ref.runId).artifacts.find(a=>a.id===ref.artifactId);
  return {dataURL:'data:image/png;base64,'+(await fs.readFile(artifact.path)).toString('base64')};
 }};
 const agent={p,turn:'archive-read',ui:{inspectionRecords:records}};
 assert.ok(!p.data.algorithmRuns.some(r=>r.runId===args.run_id));
 const summary=await readAgentAlgorithmRun(agent,{...args,include_code:false});
 assert.equal(summary.storage,'archived');assert.equal(summary.runId,args.run_id);assert.equal(summary.code,undefined);assert.equal(summary.result.width,324);
 assert.ok(!JSON.stringify(summary).includes('data:image/'));assert.equal(pixelReads,0);assert.equal(reads,1);
 const page=await readAgentAlgorithmRun(agent,{...args,reference_json:JSON.stringify(reference),artifact_id:'measurement',path:'columnMeans',offset:3,limit:5});
 assert.equal(page.total,324);assert.equal(page.items.length,5);assert.ok(page.items.every(Number.isFinite));
 const code=await readAgentAlgorithmRun(agent,{...args,path:'code',offset:0,limit:30});assert.equal(code.value,p.data.purposeScheme.operatorGraph.nodes[0].code.slice(0,30));
 const image=await readAgentInspectionImage(agent,{...args,reference_json:JSON.stringify(reference),artifact_id:'preview'});
 assert.equal(image._visualImages.length,1);assert.match(image._visualImages[0],/^data:image\/png;base64,/);assert.equal(pixelReads,1);
 await assert.rejects(readAgentAlgorithmRun(agent,{run_id:'not-this-unit',reference_json:JSON.stringify(reference)}),/不属于/);
 await assert.rejects(readAgentAlgorithmRun(agent,{...args,reference_json:JSON.stringify({...reference,unitId:'wrong-unit'})}),/身份不符/);
 await assert.rejects(readAgentInspectionImage(agent,{...args,reference_json:JSON.stringify(reference),artifact_id:'measurement'}),/没有指定的图像/);
 const facade=new Agent(p,{locked:()=>false,reference:()=>null,inspectionRecords:records});
 const compact=await facade.execute('get_inspection_unit',{reference_json:JSON.stringify(reference)});
 assert.equal(compact.context.scheme,undefined);assert.equal(compact.context.schemeId,p.purposeScheme.id);assert.equal(compact.runs[0].code,undefined);
 const expanded=await facade.execute('get_inspection_unit',{reference_json:JSON.stringify(reference),include_scheme:true});
 assert.equal(expanded.context.scheme.operatorGraph.nodes[0].code,p.purposeScheme.operatorGraph.nodes[0].code);assert.equal(pixelReads,1);
 assert.equal(p.image.id,selected);assert.equal(snapshot(),before,'read-only tools must not rehydrate history into the project');
 const archived=await records.read(reference),full=archived.runs.find(run=>run.runId===args.run_id);
 const hot={...full,procedureTrace:{schema:'agentcv-procedure-trace-1',nodes:[]},deferredProcedureTrace:{schema:'agentcv-deferred-procedure-trace-1',runId:full.runId,unitId:unit.unitId,executionId:reference.executionId}};
 p.data.algorithmRuns.push(hot);
 try{
  const readsBefore=reads,detail=await readAgentAlgorithmRun(agent,{...args,artifact_id:'measurement',path:'columnMeans',offset:3,limit:5});
  assert.equal(reads,readsBefore+1);assert.equal(detail.storage,'archived');assert.deepEqual(detail.items,page.items);
  assert.equal(p.data.algorithmRuns.at(-1),hot);assert.equal(hot.procedureTrace.nodes.length,0,'read does not expand hot history');
 }finally{p.data.algorithmRuns.pop();}
 assert.equal(snapshot(),before);
 agent.ui.inspectionRecords={...records,read:async ref=>{const saved=await records.read(ref);agent.turn='new-turn';return saved;}};
 await assert.rejects(readAgentAlgorithmRun(agent,args),/项目或对话已变更/);
});
test('invoke captures expected absent line and blocks dependent callback, independent real pixel path runs',async()=>{const p=await project(),code=`blank=np.zeros_like(gray)
a=invoke("line",lambda s:not_found("No edge exists in deliberately blank test image") if cv2.HoughLinesP(blank.astype(np.uint8),1,np.pi/180,10) is None else found(1))
b=invoke("dependent",lambda s:(_ for _ in ()).throw(RuntimeError("blocked callback must never execute")),requires=[a])
c=invoke("independent",lambda s:found(int(image.shape[1])))
save_json("measurement",{"a":a.as_dict(),"b":b.as_dict(),"c":c.as_dict()})
result={"valid":a.valid,"code":a.code}`;p.data.purposeScheme=plan(code);const r=await runDatasetScheme(p,execute,{units:[{id:'absent',imageIds:[p.data.images[0].id]}]});const run=p.data.algorithmRuns.at(-1);assert.equal(run.status,'SUCCEEDED');assert.equal(run.execution.status,'COMPLETED');assert.equal(run.procedureTrace.nodes[0].result.code,'NOT_FOUND');assert.equal(run.procedureTrace.nodes[1].status,'SKIPPED');assert.equal(run.procedureTrace.nodes[2].result.value,324);assert.equal(r.execution.units[0].result.categoryIds[0],'missing');assert.equal(r.execution.counts.execution.FAULT,0);});
test('injected operator exception is FAULT not NG/true positive, independent branch still executes',async()=>{const p=await project();p.data.purposeScheme=plan(`a=invoke("fault",lambda s:(_ for _ in ()).throw(RuntimeError("DELIBERATE FAULT INJECTION")))
b=invoke("blocked",lambda s:found(0),requires=[a])
c=invoke("independent",lambda s:found(int(image.shape[1])))
save_json("measurement",{"independent":c.value})
result={"valid":True,"width":c.value}`);const r=await runDatasetScheme(p,execute,{units:[{id:'fault',imageIds:[p.data.images[0].id],expected:{categoryIds:['missing'],provenance:{type:'human',status:'confirmed',ref:'explicit test expectation for actual source dimensions'}}}]});assert.equal(p.data.algorithmRuns.at(-1).procedureTrace.nodes[2].status,'SUCCEEDED');assert.equal(r.execution.units[0].execution.status,'FAULT');assert.deepEqual(r.execution.units[0].result.categoryIds,[]);assert.equal(r.execution.counts.regression.matched,0);assert.equal(r.execution.counts.regression.faults,1);});
test('alternative node recovers expected not-found and full declaration retains unselected branch',async()=>{const p=await project(),s=plan(),base=s.operatorGraph.nodes[0];base.code='save_json("measurement",{"absent":True})\nresult={"valid":False,"code":"NOT_FOUND"}';s.operatorGraph.nodes.push({...base,id:'fallback',when:{nodeId:'measure',status:'NOT_FOUND'},code:'save_json("measurement",{"width":int(image.shape[1])})\nresult={"valid":True,"width":int(image.shape[1])}'},{...base,id:'not-selected',when:{nodeId:'measure',status:'VALID'}});s.operatorGraph.edges=[{from:'measure',to:'fallback'},{from:'measure',to:'not-selected'}];s.metricBindings.push({metric:'width',nodeId:'fallback',path:'width'});p.data.purposeScheme=s;const r=await runDatasetScheme(p,execute,{units:[{id:'recover',imageIds:[p.data.images[0].id]}]});assert.equal(s.operatorGraph.nodes.length,3);assert.equal(r.execution.units[0].nodeStates.length,3);assert.equal(r.execution.units[0].nodeStates[2].reason,'BRANCH_NOT_SELECTED');assert.deepEqual(r.execution.units[0].result.categoryIds,['small']);});
test('cancellation stops subsequent units and multi-view cannot mean unrelated collection',async()=>{const p=await project(),abort=new AbortController(),saved=[];const r=await runDatasetScheme(p,execute,{units:p.data.images.map(i=>({id:i.id,imageIds:[i.id]})),signal:abort.signal,saveUnitResult:async x=>{saved.push(x);abort.abort();return {recordRef:{unitId:x.unit.id}};}});assert.equal(saved.length,1);assert.equal(r.execution.status,'CANCELLED');await assert.rejects(runDatasetScheme(p,execute,{units:[{id:'bad-views',imageIds:p.data.images.map(i=>i.id)}]}),/单视图/);});
test('typed existence/defect/size joint rules use tri-state predicates, never invented numeric encodings',()=>{const s=spec();s.metrics=[{id:'exists',type:'boolean'},{id:'defect',type:'enum',values:['none','pit','scratch']},{id:'width',type:'number',unit:'px',range:{min:0,max:1000}}];s.rules=[{id:'bad',categoryId:'outside',when:{any:[{not:{metric:'exists',equals:true}},{metric:'defect',in:['pit','scratch']}]}},{id:'good',categoryId:'small',when:{all:[{metric:'exists',equals:true},{metric:'defect',equals:'none'},{metric:'width',interval:{min:0,max:400,includeMin:true,includeMax:true}}]}}];s.conflicts.priority=['bad','good'];s.aggregation={mode:'priority',priority:['missing','outside','small','large']};s.coverage={policy:'fallback',fallbackCategoryId:'large'};assert.equal(compileClassificationSpec(s).ok,true);const obs=[{metric:'exists',valid:true,value:true},{metric:'defect',valid:true,value:'none'},{metric:'width',valid:true,value:324}];assert.deepEqual(classifyWorkpiece(s,obs).categoryIds,['small']);obs[1].value='pit';assert.deepEqual(classifyWorkpiece(s,obs).categoryIds,['outside']);obs[0]={metric:'exists',valid:false,status:'NOT_FOUND'};assert.deepEqual(classifyWorkpiece(s,obs).categoryIds,['missing']);assert.deepEqual(classifyWorkpiece(s,obs).defectLabels,['outside']);s.coverage={policy:'exhaustive'};assert.ok(compileClassificationSpec(s).errors.some(e=>e.code==='CLASSIFICATION_COMPLEX_COVERAGE_REQUIRES_FALLBACK'));});
test('malformed graph edges return compiler diagnostics, not exceptions',()=>{const s=plan();s.operatorGraph.edges={from:'x'};assert.ok(compileScheme(s).errors.some(e=>e.code==='EDGES_INVALID'));s.operatorGraph.edges=[null];assert.equal(compileScheme(s).ok,false);});
test('default metadata pages execute every actual workpiece and LRU eviction preserves current content-bound result',async()=>{const p=await project();const result=await runDatasetScheme(p,execute);assert.equal(result.execution.processed,2);assert.equal(result.execution.total,2);assert.equal(result.execution.counts.regression.unlabelled,2);const run=p.data.algorithmRuns.at(-1);const {algorithmRunCurrent}=await import('../src/algorithm-workspace.js');p.pixels.delete(run.sourceBinding.images[0].imageId);assert.equal(algorithmRunCurrent(p,run),true);assert.ok(result.execution.timing.unitMs.p95>0);});
test('explicit multi-view unit leases both actual images and produces one workpiece result',async()=>{const p=await project();p.data.purposeScheme.execution.inputSlots=[{id:'front',required:true},{id:'back',required:true}];p.data.purposeScheme.operatorGraph.nodes[0].code='assert len(images)==2\nassert views["front"] is images[0] and views["back"] is images[1]\nassert workpiece_unit["id"]=="one-part-two-views" and "expected" not in workpiece_unit\nwidth=sum(int(im.shape[1]) for im in images)\nsave_json("measurement",{"width":width})\nresult={"valid":True,"width":width}';p.configureImageStore({cacheEntries:1});const ids=p.data.images.map(i=>i.id);const r=await runDatasetScheme(p,execute,{units:[{id:'one-part-two-views',imageIds:ids,views:{front:ids[0],back:ids[1]}}]});assert.equal(r.execution.processed,1);assert.deepEqual(r.execution.units[0].observations.map(o=>o.value),[836]);assert.deepEqual(r.execution.units[0].result.categoryIds,['outside']);assert.ok(p.cacheInfo().entries<=1);});
test('save_layers preserves actual image geometry and references mode keeps true disk raster without inline copies',async()=>{const p=await project();p.data.purposeScheme.operatorGraph.nodes[0].expected_outputs.push({id:'layers',type:'evidence'},{id:'preview',type:'image'});p.data.purposeScheme.operatorGraph.nodes[0].code=`def work(s):
 width=int(image.shape[1])
 save_layers("layers",[{"id":"actual-frame","sourceId":image_records[0]["id"],"imageId":image_records[0]["id"],"stepId":"measure-pixels","objects":[{"id":"top-edge","type":"line","geometry":{"points":[{"x":0,"y":0},{"x":width-1,"y":0}]},"coordinateSpace":{"imageId":image_records[0]["id"]}}]}])
 save_image("preview",image)
 return found(width)
a=invoke("measure-pixels",work)
save_json("measurement",{"width":a.value})
result={"valid":a.valid,"width":a.value}`;const r=await runDatasetScheme(p,execute,{units:[{id:'layers',imageIds:[p.data.images[0].id]}],artifactMode:'references'});const run=p.data.algorithmRuns.at(-1),image=run.artifacts.find(a=>a.id==='preview');assert.equal(run.structuredLayers[0].objects[0].geometry.points[1].x,323);assert.equal(image.dataUrl,undefined);assert.ok((await fs.readFile(image.path)).length>0);assert.equal(r.execution.units[0].execution.status,'COMPLETED');});
test('101 actual Python inspections of one repeated OpenCV reference keep undo/dispatch/progress bounded (throughput probe, not independent accuracy)',async()=>{const p=await project(),image=p.data.images[0];p.data.purposeScheme.operatorGraph.nodes[0].code='a=invoke("width",lambda s:found(int(image.shape[1])))\nsave_json("measurement",{"width":a.value})\nresult={"valid":a.valid,"width":a.value}';let checkpoints=0,active=0,maxActive=0,dispatches=0,progress=0,saved=0,maxRuns=0,maxProgressUnits=0;const checkpoint=p.checkpoint.bind(p);p.checkpoint=()=>{checkpoints++;checkpoint();};const units=Array.from({length:101},(_,i)=>({id:'repeated-reference-'+i,imageIds:[image.id]})),start=performance.now();const result=await runDatasetScheme(p,async request=>{assert.equal(request.images.length,1);assert.equal(request.images[0].id,image.id);active++;maxActive=Math.max(maxActive,active);dispatches++;try{return await execute(request);}finally{active--;}},{units,onProgress:x=>{progress++;maxProgressUnits=Math.max(maxProgressUnits,x.units.length);assert.equal(x.timing.unitMs.count,x.processed);if(x.status==='RUNNING'){assert.equal(x.timing.unitMs.p95,null);assert.equal(x.timing.unitMs.p50,null);}},saveUnitResult:async payload=>{saved++;maxRuns=Math.max(maxRuns,p.data.algorithmRuns.length);assert.equal(payload.runs[0].result.width,324);assert.ok(payload.runs[0].procedureTrace.nodes[0].durationMs>=0);const file=path.join(temp,payload.unit.id+'.json');await fs.writeFile(file,JSON.stringify(payload));return {recordRef:{unitId:payload.unit.id,path:file}};}});assert.equal(checkpoints,1);assert.equal(dispatches,101);assert.equal(saved,101);assert.equal(maxActive,1);assert.ok(maxRuns<=2);assert.ok(maxProgressUnits<=1);assert.equal(progress,102);assert.equal(result.execution.unitCount,101);assert.equal(result.execution.units.length,32);assert.equal(p.data.algorithmRuns.length,1);assert.equal(result.execution.counts.regression.unlabelled,101);assert.equal(result.execution.counts.regression.matched,0);assert.ok(result.execution.timing.unitMs.p95>0);await fs.writeFile(path.join(temp,'workpiece-101-throughput-probe.json'),JSON.stringify({scope:'101 sequential real Python invocations of the same original box.png reference; not independent samples or accuracy evidence',dispatches,saved,checkpoints,maxActive,maxResidentRuns:maxRuns,maxProgressUnits,elapsedMs:performance.now()-start,timing:result.execution.timing,unlabelled:result.execution.counts.regression.unlabelled},null,2));});
test('real pixel-width QA exposes FP/FN, scoped recall, unlabelled coverage and labelled FAULT without counting it as NG/TP',async()=>{const p=await project(),sourceBytes=await p.readImageAsset(p.data.images[0].id);await p.addImages([{name:'FAULT-INJECTION-original-box.png',dataUrl:sourceBytes}],decodeBenchmarkImage);const [box,scene,faultImage]=p.data.images;p.data.purposeScheme=plan(`def deliberately_undermeasure(s):
 if image_records[0]["name"].startswith("FAULT-INJECTION-"):
  raise RuntimeError("DELIBERATE OPERATOR FAULT INJECTION FOR METRIC DENOMINATOR TEST")
 # Deliberately flawed real pixel calculation. Independent expected answers below
 # use original file width; this algorithm instead reports a half-width crop.
 width=int(image[:, :image.shape[1]//2].shape[1])
 save_json("measurement",{"width":width})
 return found(width)
a=invoke("undermeasure-pixels",deliberately_undermeasure)
result={"valid":a.valid,"width":a.value}`);const expected=category=>({categoryIds:[category],provenance:{type:'human',status:'confirmed',ref:'qa/workpiece-runtime.test.mjs: explicitly authored QA original-file-width grades; box.png header324px=>small, box_in_scene.png header512px=>large; not industrial product ground truth'}});const units=[{id:'known-small-positive',imageIds:[box.id],expected:expected('small')},{id:'known-large-negative-for-small',imageIds:[scene.id],expected:expected('large')},{id:'unlabelled-original',imageIds:[box.id]},{id:'labelled-fault-probe',imageIds:[faultImage.id],expected:expected('small')}];const result=await runDatasetScheme(p,execute,{units}),m=result.execution.counts.regression;assert.ok(result.execution.units.filter(u=>u.regression.status!=='UNLABELLED').every(u=>u.regression.expectedProvenance.type==='human'&&u.regression.expectedProvenance.ref.includes('original-file-width')));assert.equal(m.labelled,3);assert.equal(m.unlabelled,1);assert.equal(m.completedCases,2);assert.equal(m.labelledFaults,1);assert.equal(m.matched,1);assert.equal(m.mismatched,1);assert.equal(m.coverage.ratio,2/3);assert.deepEqual([m.perCategory.small.TP,m.perCategory.small.FP,m.perCategory.small.FN,m.perCategory.small.TN],[1,1,0,0]);assert.equal(m.perCategory.small.precision,.5);assert.equal(m.perCategory.small.recall,1);assert.equal(m.perCategory.small.falsePositiveRate,1);assert.equal(m.perCategory.small.endToEndDetectionRate,.5);assert.equal(m.unavailableExpectedByCategory.small,1);assert.equal(m.perCategory.small.expectedPositive,2);assert.equal(m.perCategory.small.completedExpectedPositive,1);assert.equal(m.perCategory.large.recall,0);assert.equal(m.perCategory.outside.precision,null);assert.equal(m.perCategory.outside.recall,null);assert.deepEqual(result.execution.units.at(-1).result.categoryIds,[]);assert.equal(result.execution.units.at(-1).regression.status,'FAULT');await fs.writeFile(path.join(temp,'workpiece-confusion-metrics-receipt.json'),JSON.stringify({scope:'Explicit QA original image pixel-width grades with deliberately flawed half-width calculation and marked operator fault; no industrial truth or accuracy claim',metrics:m,executionCounts:result.execution.counts.execution,units:result.execution.units.map(u=>({unitId:u.unitId,execution:u.execution.status,result:u.result,regression:u.regression}))},null,2));});
test('no human labels means every precision/recall/rate stays null, not zero or perfect accuracy',async()=>{const p=await project(),result=await runDatasetScheme(p,execute,{units:[{id:'unlabelled',imageIds:[p.data.images[0].id]}]}),m=result.execution.counts.regression;assert.equal(m.coverage.ratio,null);assert.equal(m.labelled,0);for(const row of Object.values(m.perCategory)){assert.equal(row.precision,null);assert.equal(row.recall,null);assert.equal(row.falsePositiveRate,null);assert.equal(row.endToEndDetectionRate,null);assert.deepEqual([row.TP,row.FP,row.FN,row.TN],[0,0,0,0]);}});
test('actual overlapping defect labels retain multiple findings but exactly one final category per workpiece',async()=>{const p=await project(),s=p.data.purposeScheme;s.classificationSpec.conflicts={mode:'multilabel'};s.classificationSpec.aggregation={mode:'priority',priority:['small','large','outside','missing']};s.classificationSpec.categories[0].quality='bad';s.classificationSpec.categories[1].quality='bad';s.classificationSpec.rules[0].defectLabels=['below-400-pixels'];s.classificationSpec.rules[1].defectLabels=['at-most-600-pixels'];s.classificationSpec.rules[1].when.interval.min=0;const expected=ids=>({categoryIds:ids,provenance:{type:'human',status:'confirmed',ref:'qa/workpiece-runtime.test.mjs: explicit QA final priority small over large for overlapping width findings; original box324=>small, scene512=>large'}});const r=await runDatasetScheme(p,execute,{units:p.data.images.map((i,index)=>({id:'multi-'+index,imageIds:[i.id],expected:expected(index?['large']:['small'])}))}),m=r.execution.counts.regression;assert.equal(m.matched,2);assert.equal(m.perCategory.small.TP,1);assert.equal(m.perCategory.small.TN,1);assert.equal(m.perCategory.large.TP,1);assert.equal(m.perCategory.large.TN,1);assert.equal(m.perCategory.large.FP,0);assert.equal(m.perCategory.large.precision,1);assert.equal(m.perCategory.large.recall,1);assert.equal(m.perCategory.outside.TN,2);assert.deepEqual(r.execution.units[0].result.defectLabels,['below-400-pixels','at-most-600-pixels']);assert.ok(r.execution.units.every(u=>u.result.categoryIds.length===1&&u.result.categoryId===u.result.categoryIds[0]));assert.equal(Object.values(r.execution.counts.categories).reduce((a,b)=>a+b,0),2);assert.equal(Object.values(r.execution.counts.exits).reduce((a,b)=>a+b,0),r.execution.processed);});

test('corrupted real imported PNG and nonexistent input become per-unit FAULT while next actual image still executes',async()=>{const p=await project(),[bad,good]=p.data.images;await runDatasetScheme(p,execute,{units:[{id:'before-observed-corruption',imageIds:[bad.id]}]});const previous=p.data.algorithmRuns.at(-1);bad.dataURL='data:image/png;base64,'+Buffer.from('DELIBERATELY CORRUPTED ORIGINAL PNG BYTES').toString('base64');p.pixels.delete(bad.id);let dispatched=0;const r=await runDatasetScheme(p,request=>{dispatched++;return execute(request);},{units:[{id:'missing-input',imageIds:['nonexistent-input-ID-for-fault-test']},{id:'corrupt-input',imageIds:[bad.id]},{id:'actual-next-good',imageIds:[good.id]}]});assert.equal(dispatched,1);assert.equal(r.execution.status,'COMPLETED_WITH_FAULTS');assert.deepEqual(r.execution.counts.execution,{COMPLETED:1,FAULT:2,CANCELLED:0});assert.ok(r.execution.units.slice(0,2).every(u=>u.execution.faults[0].reason==='INPUT_UNAVAILABLE'&&u.execution.faults[0].phase==='input-read'&&u.runIds.length===0&&u.evidenceReady===false&&u.result.status==='FAULT'&&!u.result.categoryIds.length));assert.match(r.execution.units[0].execution.faults[0].error.message,/不存在/);assert.match(r.execution.units[1].execution.faults[0].error.message,/哈希/);assert.deepEqual(r.execution.units[2].result.categoryIds,['large']);const {algorithmRunCurrent}=await import('../src/algorithm-workspace.js');assert.equal(algorithmRunCurrent(p,previous),false,'observed source corruption invalidates the previous result without re-reading all source bytes');});
test('durable eviction retains explicitly referenced old image/layers and evicts unreferenced actual runs',async()=>{const p=await project(),board=p.ensureProjectCanvas(),first=p.data.images[0],runIds=[];p.data.purposeScheme.operatorGraph.nodes[0].expected_outputs.push({id:'layers',type:'evidence'},{id:'preview',type:'image'});p.data.purposeScheme.operatorGraph.nodes[0].code=`def inspect(s):
 width=int(image.shape[1])
 save_json("measurement",{"width":width})
 save_image("preview",image)
 save_layers("layers",[{"id":"frame","sourceId":image_records[0]["id"],"imageId":image_records[0]["id"],"stepId":"actual-width","objects":[{"id":"top","type":"line","geometry":{"points":[{"x":0,"y":0},{"x":width-1,"y":0}]},"coordinateSpace":{"imageId":image_records[0]["id"]}}]}])
 return found(width)
a=invoke("actual-width",inspect)
result={"valid":a.valid,"width":a.value}`;const r=await runDatasetScheme(p,execute,{units:Array.from({length:5},(_,i)=>({id:'pin-probe-'+i,imageIds:[first.id]})),saveUnitResult:async payload=>{const run=payload.runs[0];runIds.push(run.runId);if(runIds.length<=2){const image=run.artifacts.find(a=>a.id==='preview'),bytes=await fs.readFile(image.path),reference={label:'actual pinned output '+runIds.length,kind:'stage',dataURL:'data:image/png;base64,'+bytes.toString('base64'),width:image.width,height:image.height,source:{runId:run.runId,artifactId:image.id,imageId:first.id,artifactSha256:image.sha256}},added=p.addInquiryImage(reference,{boardId:board.id,actor:runIds.length===1?'agent':'human'});if(runIds.length===1)p.referenceCanvasLayer(board.id,{itemId:added.item.id,runId:run.runId,layerId:'frame'});}const recordPath=path.join(temp,'pinned-'+payload.unit.id+'.json');await fs.writeFile(recordPath,JSON.stringify(payload));return {recordRef:{unitId:payload.unit.id,executionId:payload.executionId,path:recordPath}};}});assert.equal(r.execution.processed,5);assert.deepEqual(p.data.algorithmRuns.map(x=>x.runId),[runIds[0],runIds[1],runIds[4]]);assert.equal(p.getStructuredLayers(runIds[0])[0].objects[0].geometry.points[1].x,323);assert.equal(p.data.visualInquiry.boards.find(b=>b.id===board.id).layerReferences[0].runId,runIds[0]);assert.equal(p.data.algorithmRuns.some(x=>x.runId===runIds[2]||x.runId===runIds[3]),false);});
test('capabilities expose real canonical JSON schema, bounded image metadata pages and actual source relationships',async()=>{const p=await project(),base=p.data.images[0],board=p.ensureProjectCanvas(),source=p.canvasProjectContext(board.id).sources[0];const actual=await import('../src/purpose-scheme-api.js');const rows=Array.from({length:10001},(_,i)=>({...base,id:'repeated-reference-'+i,name:'same-original-reference-'+i}));p.data.images=new Proxy(rows,{get(target,key,receiver){if(key==='map')throw Error('Capabilities must not map all source images');return Reflect.get(target,key,receiver);}});const c=actual.purposeSchemeCapabilities(p,{offset:100,limit:7});assert.equal(c.images.length,7);assert.equal(c.images[0].id,'repeated-reference-100');assert.equal(c.imagePage.total,10001);assert.equal(c.imagePage.nextOffset,107);assert.equal(c.imagePage.hasMore,true);assert.equal(JSON.stringify(c.images).includes('data:image'),false);assert.equal(c.canonicalSchema.properties.execution.properties.unit.const,'workpiece');assert.ok(c.canonicalSchema.$defs.condition.oneOf.some(x=>x.properties?.all));assert.ok(c.canonicalSchema.$defs.unit.properties.views);assert.equal(c.inputRelationships.sources[0].id,source.id);assert.equal(c.inputRelationships.graph.nodes[0].id,'measure');assert.equal(actual.purposeSchemeCapabilities(p).images.length,50);assert.throws(()=>actual.purposeSchemeCapabilities(p,{limit:201}),/1–200/);});

test('capability schema discovery survives incomplete malformed authoring and returns corrective diagnostics',async()=>{const p=await project(),{purposeSchemeCapabilities}=await import('../src/purpose-scheme-api.js');p.data.purposeScheme.operatorGraph.edges={invalid:true};p.data.purposeScheme.operatorGraph.nodes[0].inputs={broken:null};p.data.purposeScheme.operatorGraph.nodes[0].prerequisites={anyOf:'not-an-array'};const c=purposeSchemeCapabilities(p);assert.equal(c.compilation.ok,false);for(const code of ['EDGES_INVALID','NODE_INPUT_INVALID','ALTERNATIVE_INPUT_INVALID'])assert.ok(c.compilation.errors.some(e=>e.code===code));assert.ok(c.canonicalSchema.$defs.node);p.data.purposeScheme.classificationSpec.metrics={invalid:true};assert.equal(purposeSchemeCapabilities(p).compilation.ok,false);});
test('final multilabel出口 is rejected with actionable diagnostics instead of silently choosing a category',()=>{const s=spec();s.conflicts={mode:'multilabel'};s.aggregation={mode:'multilabel'};const c=compileClassificationSpec(s);assert.equal(c.ok,false);assert.ok(c.errors.some(e=>e.code==='CLASSIFICATION_AGGREGATION_REQUIRED'&&/最终/.test(e.message)));s.aggregation={mode:'all-good'};assert.ok(compileClassificationSpec(s).errors.some(e=>e.code==='CLASSIFICATION_FINAL_CATEGORY_AMBIGUOUS'));});
test('fixed real template reference is available by slot, is not a workpiece view and never inflates unit count or labels',async()=>{const p=await project(),[template,scene]=p.data.images;p.data.purposeScheme.execution.referenceInputs={template:template.id};p.data.purposeScheme.operatorGraph.nodes[0].code=`assert len(images)==1 and len(image_records)==1
assert image_records[0]["id"]!=reference_records["template"]["id"]
assert references["template"].shape[:2]==(223,324)
assert image.shape[:2]==(384,512)
save_json("measurement",{"width":int(image.shape[1]),"referenceWidth":int(references["template"].shape[1]),"referenceSha":reference_records["template"]["sha256"]})
result={"valid":True,"width":int(image.shape[1])}`;let dispatched;const r=await runDatasetScheme(p,request=>{dispatched=request;return execute(request);},{units:[{id:'one-scene-with-fixed-template',imageIds:[scene.id]}]});const record=r.execution.units[0],run=p.data.algorithmRuns.at(-1);assert.equal(dispatched.images.length,2);assert.equal(dispatched.workpieceUnit.imageIds.length,1);assert.equal(dispatched.referenceInputs.template,template.id);assert.deepEqual(record.imageIds,[scene.id]);assert.equal(record.referenceInputs.template,template.id);assert.equal(record.referenceIdentities.template.contentSha256,template.contentSha256);assert.equal(run.sourceBinding.images.length,2);assert.equal(run.result.width,512);assert.equal(run.artifacts[0].data.referenceWidth,324);assert.equal(r.execution.processed,1);assert.equal(r.execution.counts.regression.unlabelled,1);assert.equal(Object.values(r.execution.counts.exits).reduce((a,b)=>a+b,0),1);});
test('parent purpose becomes invalid after actual child FAULT, outside consumer waits and independent branch continues',async()=>{const p=await project(),base=p.data.purposeScheme.operatorGraph.nodes[0],s=p.data.purposeScheme;s.operatorGraph.nodes=[base,{...base,id:'consumer',inputs:{parent:{nodeId:base.id,artifactId:'measurement'}},code:'raise RuntimeError("consumer must be blocked until child completion")'},{...base,id:'child',parentId:base.id,code:'raise RuntimeError("DELIBERATE CHILD FAULT FOR PARENT PURPOSE LIFECYCLE")'},{...base,id:'independent'}];s.operatorGraph.edges=[{from:base.id,to:'consumer'},{from:base.id,to:'child'}];const c=compileScheme(s);assert.equal(c.ok,true,JSON.stringify(c.errors));assert.ok(c.order.indexOf('child')<c.order.indexOf('consumer'));const r=await runDatasetScheme(p,execute,{units:[{id:'parent-child-fault',imageIds:[p.data.images[0].id]}]}),states=r.execution.units[0].nodeStates,parent=states.find(n=>n.nodeId===base.id);assert.equal(parent.ownStatus,'VALID');assert.equal(parent.status,'FAULT');assert.equal(parent.purposeValid,false);assert.equal(p.data.algorithmRuns.find(n=>n.schemeNodeId===base.id).status,'SUCCEEDED','actual parent execution facts remain intact');assert.equal(states.find(n=>n.nodeId==='consumer').status,'SKIPPED');assert.equal(states.find(n=>n.nodeId==='independent').status,'VALID');assert.equal(p.data.algorithmRuns.some(n=>n.schemeNodeId==='consumer'),false);assert.equal(r.execution.units[0].finalExit,'FAULT');assert.equal(r.execution.counts.exits.FAULT,1);assert.equal(Object.values(r.execution.counts.categories).reduce((a,b)=>a+b,0),0);});
test('canonical delivery gate rejects undecomposed code even with root rationale and matching known QA answer',async()=>{const p=await project(),expected={categoryIds:['small'],provenance:{type:'human',status:'confirmed',ref:'qa/workpiece-runtime.test.mjs: explicit original box width324 pixel-grade QA, no industrial truth'}};const r=await runDatasetScheme(p,execute,{units:[{id:'untraced-code-must-stay-diagnostic',imageIds:[p.data.images[0].id],expected}]}),run=p.data.algorithmRuns.at(-1);assert.equal(run.evidenceAudit.procedureStatus,'UNDECOMPOSED');assert.equal(r.execution.units[0].regression.status,'MATCH');assert.equal(r.execution.units[0].evidenceReady,false);assert.deepEqual(r.execution.counts.evidence,{ready:0,notReady:1});const{projectSchemeStatus}=await import('../src/purpose-project-status.js');assert.notEqual(projectSchemeStatus(p).identity,'SCHEME_VALIDATED');});
test('explicit alternative children recover their parent purpose after expected NOT_FOUND without hiding actual execution facts',async()=>{const p=await project(),base=p.data.purposeScheme.operatorGraph.nodes[0],s=p.data.purposeScheme;s.operatorGraph.nodes=[{...base,id:'group',prerequisites:{anyOf:['primary','fallback']},inputs:{primary:{nodeId:'primary',artifactId:'measurement'},fallback:{nodeId:'fallback',artifactId:'measurement'}},code:'width=upstream["fallback"]["artifact"]["data"]["width"]\nsave_json("measurement",{"width":width})\nresult={"valid":True,"width":width}'},{...base,id:'primary',parentId:'group',code:'edges=cv2.HoughLinesP(np.zeros_like(gray).astype(np.uint8),1,np.pi/180,10)\nassert edges is None\nsave_json("measurement",{"found":False})\nresult={"valid":False,"code":"NOT_FOUND"}'},{...base,id:'fallback',parentId:'group',when:{nodeId:'primary',status:'NOT_FOUND'}}];s.operatorGraph.edges=[{from:'primary',to:'fallback'},{from:'primary',to:'group'},{from:'fallback',to:'group'}];s.metricBindings=[{metric:'width',nodeId:'group',path:'width'}];const c=compileScheme(s);assert.equal(c.ok,true,JSON.stringify(c.errors));const r=await runDatasetScheme(p,execute,{units:[{id:'recover-parent',imageIds:[p.data.images[0].id]}]}),record=r.execution.units[0];assert.equal(record.execution.status,'COMPLETED');assert.equal(record.nodeStates.find(n=>n.nodeId==='primary').ownStatus,'NOT_FOUND');assert.equal(record.nodeStates.find(n=>n.nodeId==='group').purposeStatus,'VALID');assert.equal(record.result.categoryId,'small');assert.equal(record.finalExit,'PRODUCT:small');});

test('flow toolbar requests execute one actual workpiece or the real source sequentially',async()=>{const p=await project();p.ensureProjectCanvas();const one=await runDatasetScheme(p,execute,flowExecutionRequest(p,false));assert.equal(one.execution.processed,1);assert.equal(one.execution.units.length,1);const many=await runDatasetScheme(p,execute,flowExecutionRequest(p,true));assert.equal(many.execution.processed,2);assert.equal(many.execution.units.length,2);assert.deepEqual(new Set(many.execution.units.flatMap(u=>u.imageIds)),new Set(p.data.images.map(i=>i.id)));});

test('actual sequential execution exposes current-unit running/completed states and never reuses the previous unit overlay',async()=>{
 const {buildCurrentSchemeFlow}=await import('../src/current-scheme-flow.js');
 const {activeWorkpieceExecution}=await import('../src/workpiece-live-state.js');
 const p=await project(),s=p.data.purposeScheme,base=s.operatorGraph.nodes[0];
 base.code='save_json("measurement",{"width":int(image.shape[1])})\nresult={"valid":bool(image.shape[1]<400),"width":int(image.shape[1]),"code":"NOT_FOUND" if image.shape[1]>=400 else "FOUND"}';
 s.operatorGraph.nodes.push({...base,id:'follow',code:'save_json("measurement",{"width":int(image.shape[1])})\nresult={"valid":True,"width":int(image.shape[1])}'});
 s.operatorGraph.edges=[{from:'measure',to:'follow'}];
 const seen=[],units=p.data.images.map((image,i)=>({id:'live-'+i,imageIds:[image.id]}));
 await runDatasetScheme(p,execute,{units,onNodeProgress:live=>{const graph=buildCurrentSchemeFlow(p);seen.push({phase:live.phase,unitId:live.unitId,runIds:[...graph.runIds],statuses:Object.fromEntries(graph.flow.nodes.filter(n=>n.schemeNodeId).map(n=>[n.schemeNodeId,n.status])),source:graph.flow.nodes.find(n=>n.kind==='source').imageIds});assert.equal(graph.live,true);assert.equal(graph.unitId,live.unitId);}});
 for(const unit of units){const start=seen.find(x=>x.unitId===unit.id&&x.phase==='unit-started');assert.deepEqual(start.runIds,[]);assert.deepEqual(start.statuses,{measure:'DECLARED',follow:'DECLARED'});assert.deepEqual(start.source,unit.imageIds);assert.ok(seen.some(x=>x.unitId===unit.id&&x.statuses.measure==='RUNNING'));}
 assert.ok(seen.some(x=>x.unitId==='live-0'&&x.statuses.measure==='SUCCEEDED'&&x.statuses.follow==='RUNNING'));
 assert.ok(seen.some(x=>x.unitId==='live-1'&&x.statuses.measure==='NOT_FOUND'&&x.statuses.follow==='SKIPPED'));
 assert.equal(activeWorkpieceExecution(p),null);assert.equal(p.data.datasetExecutions.at(-1).activeUnit,undefined);
 const record=p.data.datasetExecutions.at(-1).units.at(-1),flow=buildCurrentSchemeFlow({data:p.data,inspectionSelection:{executionId:p.data.datasetExecutions.at(-1).id,unitId:record.unitId,record}},{runId:record.runIds[0]}).flow;
 assert.equal(flow.nodes.find(n=>n.id==='scheme::classification').status,'SUCCEEDED');assert.equal(flow.nodes.find(n=>n.id==='scheme::category:missing').judgement,'NG');
});

test('actual NOT_FOUND diagnostic image remains a current live frame and can be frozen for discussion',async()=>{
 const {resolveNodeOutput,outputImageReference}=await import('../src/node-output-model.js');
 const p=await project();p.data.purposeScheme=plan(`blank=np.zeros_like(gray)
lines=cv2.HoughLinesP(blank.astype(np.uint8),1,np.pi/180,10)
save_json("measurement",{"found":lines is not None})
save_image("diagnostic",blank)
result={"valid":lines is not None,"code":"NOT_FOUND" if lines is None else "FOUND"}`);
 p.data.purposeScheme.operatorGraph.nodes[0].expected_outputs.push({id:'diagnostic',type:'image',role:'result'});
 await runDatasetScheme(p,execute,{units:[{id:'real-absent-diagnostic',imageIds:[p.data.images[0].id]}]});
 const output=resolveNodeOutput(p,{schemeNodeId:'measure'});assert.equal(output.status,'NOT_FOUND');assert.equal(output.artifacts.length,1);
 const artifact=output.artifacts[0];if(!artifact.dataURL&&!artifact.dataUrl)p.setInspectionArtifactPreview(output.run.runId,artifact.id,'data:image/png;base64,'+(await fs.readFile(artifact.path)).toString('base64'));
 const added=p.addInquiryImage(outputImageReference(output,artifact));p.bindInquiryLiveOutput(added.board.id,added.item.id,{schemeNodeId:'measure',artifactId:'diagnostic'});
 const state=p.inquiryLiveOutputState(added.board.id,added.item.id);assert.equal(state.status,'NOT_FOUND');assert.equal(state.frameAvailable,true);assert.ok(p.captureInquirySnapshot(added.board.id).items[0].frozenLiveOutput);p.freezeInquiryLiveOutput(added.board.id,added.item.id);assert.equal(p.inquiryLiveOutputState(added.board.id,added.item.id).mode,'fixed');
});

test('separate real single-image inspections release previously durable unpinned runs, with original records readable',async()=>{
 const p=await project(),records=[];
 for(let i=0;i<3;i++){
  const result=await runDatasetScheme(p,execute,{units:[{id:'separate-'+i,imageIds:[p.data.images[0].id]}],saveUnitResult:async product=>{const file=path.join(temp,'separate-'+i+'.json');await fs.writeFile(file,JSON.stringify(product));records.push(file);return {recordRef:{executionId:product.executionId,unitId:product.unit.id,path:file}};}});
  assert.equal(result.execution.status,'COMPLETED');assert.equal(p.data.algorithmRuns.length,1);assert.equal(p.data.algorithmRuns[0].runId,result.runs[0].runId);
 }
 assert.equal(p.data.datasetExecutions.length,3);for(const file of records){const product=JSON.parse(await fs.readFile(file));assert.equal(product.record.result.categoryId,'small');assert.ok(product.context.scheme);assert.equal(product.runs[0].execution.status,'COMPLETED');}
});

 test('legacy delivery API redirects current workpiece plans without pretending the actual run is missing',async()=>{
 const p=await project(),agent=new Agent(p,{locked:()=>false,reference:()=>null});
 await assert.rejects(agent.execute('verify_pipeline_delivery',{}),error=>error.code==='WRONG_PLAN_API'&&error.details.next.includes('get_dataset_execution'));
 });

test('file-backed pending inputs dispatch before decode and pass actual verified identity to the gate',async()=>{
 const p=await project(),image=p.data.images[0],raster=p.pixels.get(image.id),url=image.dataURL,raw=Buffer.from(url.split(',')[1],'base64'),hash=createHash('sha256').update(raw).digest('hex');
 image.contentSha256=hash;image.assetRef={root:'/test-owned',$asset:`assets/${hash}.png`,mime:'image/png',sha256:hash,size:raw.length};delete image.dataURL;p.pixels.delete(image.id);
 let ready,dispatched=false;const pending=new Promise(resolve=>ready=resolve);p.ensureImagePixels=async()=>{await pending;p.pixels.set(image.id,raster);return raster;};
 await assert.rejects(runDatasetScheme(p,()=>{throw Error('unexpected node dispatch');},{units:[{id:'overlap',imageIds:[image.id]}],parallelInputVerification:true,fileBackedInputs:true,executeSession:async(request,{inputVerification})=>{
  dispatched=true;assert.equal(p.pixels.has(image.id),false);assert(inputVerification);assert.equal(request.shared.images[0].assetRef.sha256,hash);ready();assert.deepEqual(await inputVerification,request.shared.sourceBinding);throw Error('stop after verified dispatch');
 }}),/stop after verified dispatch/);
 assert(dispatched);assert.equal(p.imageStore.leases.size,0);
});

test('failed overlapped input verification discards speculative result and records a normal input fault',async()=>{
 const p=await project(),image=p.data.images[0],hash='a'.repeat(64);image.contentSha256=hash;image.assetRef={root:'/test-owned',$asset:`assets/${hash}.png`,mime:'image/png',sha256:hash,size:10};delete image.dataURL;p.pixels.delete(image.id);
 let rejectInput;const pending=new Promise((_,reject)=>rejectInput=reject);p.ensureImagePixels=()=>pending;const saved=[];
 const result=await runDatasetScheme(p,()=>{throw Error('must not run fallback operator for corrupt input');},{units:[{id:'corrupt-overlap',imageIds:[image.id]}],parallelInputVerification:true,fileBackedInputs:true,executeSession:async(request,{inputVerification})=>{
  assert(inputVerification);rejectInput(Error('corrupt original bytes'));await assert.rejects(inputVerification,/corrupt original bytes/);throw Error('native input gate rejected');
 },saveUnitResult:async product=>{saved.push(product);return {recordRef:{unitId:product.unit.id,executionId:product.executionId}};}});
 assert.equal(result.execution.status,'COMPLETED_WITH_FAULTS');assert.equal(result.execution.counts.execution.FAULT,1);assert.equal(saved.length,1);assert.equal(saved[0].runs.length,0);assert.equal(saved[0].record.execution.faults[0].reason,'INPUT_UNAVAILABLE');assert.equal(p.imageStore.leases.size,0);
});

test('cancellation while first input is unverified records cancellation without adopting speculative runs',async()=>{
 const p=await project(),image=p.data.images[0],raster=p.pixels.get(image.id),hash='a'.repeat(64);image.contentSha256=hash;image.assetRef={root:'/test-owned',$asset:`assets/${hash}.png`,mime:'image/png',sha256:hash,size:10};delete image.dataURL;p.pixels.delete(image.id);
 let ready;const pending=new Promise(resolve=>ready=resolve);p.ensureImagePixels=async()=>{await pending;p.pixels.set(image.id,raster);return raster;};const controller=new AbortController(),saved=[];
 const result=await runDatasetScheme(p,()=>{throw Error('cancelled input cannot run operator');},{units:[{id:'cancel-overlap',imageIds:[image.id]}],parallelInputVerification:true,fileBackedInputs:true,signal:controller.signal,executeSession:async(request,{inputVerification})=>{
  assert(inputVerification);controller.abort();throw Error('SESSION_INPUT_VERIFICATION_CANCELLED');
 },saveUnitResult:async product=>{saved.push(product);return {recordRef:{unitId:product.unit.id,executionId:product.executionId}};}});
 assert.equal(result.execution.status,'CANCELLED');assert.equal(result.execution.counts.execution.CANCELLED,1);assert.equal(result.execution.counts.execution.FAULT,0);assert.equal(saved[0].runs.length,0);assert.equal(saved[0].record.execution.status,'CANCELLED');assert.equal(p.imageStore.leases.size,0);ready();
});

test('program compilation starts before checkpoint, settles before dispatch and rejects stale project adoption',async()=>{
 for(const stale of [false,true]){
  const p=await project();let finish,started=false,dispatched=false;
  const pending=new Promise(resolve=>finish=resolve),checkpoint=p.checkpoint;
  p.checkpoint=function(){assert.equal(started,true);checkpoint.call(this);if(stale)this.epoch++;finish({prepared:1,calls:0});};
  await assert.rejects(runDatasetScheme(p,()=>assert.fail('unexpected node fallback'),{units:[{id:'compile-overlap',imageIds:[p.image.id]}],preparePrograms:scheme=>{assert.deepEqual(scheme,p.data.purposeScheme);started=true;return pending;},executeSession:async()=>{dispatched=true;assert.equal(p.data.datasetExecutions.at(-1).programPreparation.value.calls,0);throw Error('dispatch reached');}}),stale?/程序准备期间改变/:/dispatch reached/);
  assert.equal(dispatched,!stale);assert.equal(p.imageStore.leases.size,0);
  p.checkpoint=checkpoint;
  await assert.rejects(runDatasetScheme(p,()=>assert.fail('unexpected fallback'),{units:[{id:'retry',imageIds:[p.image.id]}],executeSession:async()=>{throw Error('lock released');}}),/lock released/);
 }
});
test('failed optional program preparation retains ordinary real execution',async()=>{
 const p=await project();const result=await runDatasetScheme(p,execute,{units:[{id:'compile-fallback',imageIds:[p.image.id]}],preparePrograms:async()=>{throw Error('preparation unavailable');}});
 assert.equal(result.execution.status,'COMPLETED');assert.equal(p.data.datasetExecutions.at(-1).programPreparation.ready,false);assert.match(p.data.datasetExecutions.at(-1).programPreparation.error,/preparation unavailable/);
});
test('an empty batch still joins compile preparation before releasing the batch',async()=>{
 const p=await project();let finish,settled=false;
 const pending=new Promise(resolve=>finish=resolve);
 const work=runDatasetScheme(p,()=>assert.fail('empty batch dispatched'),{units:[],preparePrograms:()=>pending,executeSession:()=>assert.fail('empty batch dispatched')}).then(value=>{settled=true;return value;});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);finish({prepared:1});await work;assert.equal(settled,true);assert.equal(p.data.datasetExecutions.at(-1).programPreparation.ready,true);
});

test('toolbar selection defers compilation to runner and rejects a scheme changed before dispatch',async()=>{
 const p=await project();p.ensureProjectCanvas();
 p.compilePurposeScheme=()=>assert.fail('selection must not compile');
 const request=flowExecutionSelection(p,false);
 p.data.purposeScheme.operatorGraph.nodes=[];
 let dispatched=0,checkpoints=0;
 p.checkpoint=()=>{checkpoints++;};
 await assert.rejects(runDatasetScheme(p,()=>{dispatched++;},request),error=>error.code==='SCHEME_COMPILE_FAILED');
 assert.equal(dispatched,0);assert.equal(checkpoints,0);
});
test('selection-only toolbar request executes the real source through mandatory runner validation',async()=>{
 const p=await project();p.ensureProjectCanvas();
 p.compilePurposeScheme=()=>assert.fail('selection must not compile');
 const result=await runDatasetScheme(p,execute,flowExecutionSelection(p,true));
 assert.equal(result.execution.status,'COMPLETED');assert.equal(result.execution.processed,2);
 assert.deepEqual(new Set(result.execution.units.flatMap(unit=>unit.imageIds)),new Set(p.data.images.map(image=>image.id)));
});


test('inspection trace capture defaults to essential and explicit diagnostics restores full collection',async()=>{
 const p=await project(),units=[{id:'capture-one',imageIds:[p.data.images[0].id]}];
 let dispatched=0;
 await assert.rejects(runDatasetScheme(p,()=>{dispatched++;},{units,expectedSchemeFingerprint:'wrong-scheme'}),/方案.*不同/);
 assert.equal(dispatched,0);
 for(const diagnostics of [false,true]){
  const requests=[];
  await runDatasetScheme(p,async request=>{requests.push(request);return execute(request);},{units,artifactMode:'inspection',diagnostics});
  assert.ok(requests.length);assert.ok(requests.every(r=>r.procedureValueCapture===(diagnostics?'full':'essential')));
 }
});
