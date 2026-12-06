import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {Workspace} from '../src/workspace.js';
import {decodeBenchmarkImage} from '../scripts/agentcv-benchmark-batch.mjs';
import {compileScheme,schemeFingerprint} from '../src/purpose-compiler.js';
import {runDatasetScheme,algorithmRunCurrent,auditAlgorithmRun} from '../src/algorithm-workspace.js';
import {buildProgramFlow} from '../src/program-flow.js';
import {setNodeDocumentation,nodeDocumentation} from '../src/node-documentation.js';
import {agentTools} from '../src/agent-contract.js';
import {createPipelinePlan} from '../src/pipeline-registry.js';
import {buildNodeDocumentationPage,buildNodeAnimationPage} from '../src/node-documentation-page.js';
import {validatePipelineEvidenceProposal} from '../src/pipeline-evidence-contract.js';

const require=createRequire(import.meta.url),{createCanvas}=require('../../qa/node_modules/@napi-rs/canvas');
const exec=promisify(execFile),desktop=path.resolve(new URL('..',import.meta.url).pathname);
function plan(){return {id:'documentation-qa',execution:{unit:'workpiece',inputSlots:[{id:'image',required:true}]},classificationSpec:{schema:'agentcv-classification-spec-1',id:'size',provenance:[{type:'human',ref:'QA image-width rule only',status:'confirmed'}],categories:[{id:'known',label:'已读尺寸',quality:'good'},{id:'missing',label:'缺少',quality:'undetermined'}],metrics:[{id:'width',unit:'px',range:{min:0,max:1000}}],rules:[{id:'size',categoryId:'known',when:{metric:'width',interval:{min:0,max:1000,includeMin:true,includeMax:true}}}],coverage:{policy:'exhaustive'},missing:{NOT_FOUND:'missing',MISSING:'missing',SKIPPED:'missing'},conflicts:{mode:'priority',priority:['size']},aggregation:{mode:'all-good'},fault:{exit:'FAULT'}},operatorGraph:{nodes:[{id:'measure',title:'读取像素尺寸',documentation:'直接读图宽，不推估实际工件尺寸。',parameters:{},expected_outputs:[{id:'size',type:'evidence'}],code:'with step("size", documentation="这里只读原图的像素宽度。") as s:\n    width = int(image.shape[1])\n    s.set_output("width", width)\n    save_json("size", {"width": width})\nresult = {"valid": True, "width": width}'}],edges:[]},metricBindings:[{metric:'width',nodeId:'measure',path:'width'}]};}

test('free documentation survives real Python execution, persistence and edits without invalidating results',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'agentcv-node-documentation-'));
 try{
  const p=new Workspace(),canvas=createCanvas(32,24);canvas.getContext('2d').fillRect(0,0,32,24);
  await p.addImages([{name:'width-qa.png',dataUrl:canvas.toDataURL('image/png')}],decodeBenchmarkImage);p.data.purposeScheme=plan();
  assert.equal(compileScheme(p.purposeScheme).ok,true);
  const result=await runDatasetScheme(p,async request=>{
   const file=path.join(temp,'request.json');await fs.writeFile(file,JSON.stringify({...request,runId:'documentation-actual-run'}));
   await exec(path.join(desktop,'runtime/python/bin/python3'),[path.join(desktop,'scripts/cv-runtime.py'),'--run',file,temp]);
   return JSON.parse(await fs.readFile(path.join(temp,'result.json'),'utf8'));
  },{units:[{id:'part',imageIds:[p.image.id]}]});
  assert.equal(result.execution.counts.execution.FAULT,0);
  const run=p.data.algorithmRuns[0];assert.equal(run.status,'SUCCEEDED',run.traceback);assert.equal(run.result.width,32);
  assert.equal(run.evidenceAudit.status,'READY_FOR_REVIEW',JSON.stringify(run.evidenceAudit.errors));assert.equal(run.artifacts.length,1,'no documentation-only images are required');
  assert.equal(run.documentation,p.purposeScheme.operatorGraph.nodes[0].documentation);assert.equal(run.procedureTrace.nodes[0].documentation,'这里只读原图的像素宽度。');
  const before=JSON.stringify(run),basis=schemeFingerprint(p.purposeScheme),next='# 尺寸从哪里来\n\n直接读取图像宽度，这不是毫米测量。\n\n'+('自由段落，无需三栏。\n\n'.repeat(30));
  setNodeDocumentation(p,'measure',next,{schemeId:p.purposeScheme.id});
  assert.equal(schemeFingerprint(p.purposeScheme),basis);assert.equal(algorithmRunCurrent(p,run),true);assert.equal(JSON.stringify(run),before,'immutable execution snapshot');
  assert.equal(buildProgramFlow(p).nodes[0].documentation,next);
  const saved=JSON.parse(JSON.stringify(p.data));assert.equal(saved.purposeScheme.operatorGraph.nodes[0].documentation,next);
  const missing=structuredClone(run);missing.artifacts=[];assert.equal(auditAlgorithmRun(missing,run.expectedOutputs).status,'DIAGNOSTIC_ONLY');
  const broken=structuredClone(run);broken.procedureTrace.nodes[0].dependencyInstances=['absent'];assert.equal(auditAlgorithmRun(broken,run.expectedOutputs).status,'DIAGNOSTIC_ONLY');
  const duplicate=structuredClone(run);duplicate.procedureTrace.nodes.push({...duplicate.procedureTrace.nodes[0],id:'unrelated',instanceId:'unrelated#1'});
  assert.ok(auditAlgorithmRun(duplicate,run.expectedOutputs).errors.some(e=>e.code==='PROCEDURE_ARTIFACT_MULTIPLE_PRODUCERS'),'unrelated steps cannot claim another producer’s artifact');
  p.purposeScheme.operatorGraph.nodes[0].code+='\n# executable change';assert.equal(algorithmRunCurrent(p,run),false);
  assert.equal(buildProgramFlow(p).nodes[0].documentation,run.documentation,'historical results retain their original document');
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});
test('legacy prose remains readable without three fixed headings',()=>{
 const legacy={justification:{tool:{reason:'定位外框。'},parameters:[{name:'threshold',reason:'暂用设置，未比较。',source:'agent-proposal'}],boundaries:[{condition:'遮挡尚未验证。',onFailure:'UNKNOWN'}]}};
 const doc=nodeDocumentation(legacy);assert.equal(doc.legacy,true);for(const value of ['定位外框','暂用设置','遮挡尚未验证'])assert.ok(doc.text.includes(value));assert.doesNotMatch(doc.text,/为何使用此|适用边界/);
 assert.deepEqual(nodeDocumentation({...legacy,documentation:'单段说明'}),{text:'单段说明',legacy:false});
});
test('tool and schema allow documents without fixed justification fields',()=>{
 const tool=agentTools.find(t=>t.function.name==='run_algorithm').function.parameters;
 assert.ok(!tool.required.includes('justification'));assert.equal(tool.properties.documentation.type,'string');
 assert.ok(agentTools.some(t=>t.function.name==='set_node_documentation'));
 const scheme=plan();scheme.operatorGraph.nodes[0].documentation=42;assert.equal(compileScheme(scheme).ok,false);
 const builtin=createPipelinePlan({task:'holes',documentations:{features:'这里量测封闭孔洞。'}});assert.equal(validatePipelineEvidenceProposal(builtin).valid,true);
});

test('output-mode fast refresh opens, preserves scrolling, updates and closes the document without rebuilding images',async()=>{
 const {createHarness}=require('./workflow-ui-harness.cjs'),h=await createHarness();
 try{
  const p=h.api.project;p.data.purposeScheme=h.w.JSON.parse(JSON.stringify(plan()));await h.api.go(6);await h.tick();
  const view=h.api.inquiryView,flow=view.programFlow;view.outputView.focus('measure');view.render();
  const image=view.outputView.surface.image;flow.openEvidence('scheme::measure');
  const panel=h.w.document.querySelector('.node-document-panel');assert.ok(panel);assert.match(panel.textContent,/直接读图宽/);assert.equal(panel.querySelector('nav'),null);
  const body=panel.querySelector('.program-evidence-body');body.scrollTop=100;view.render();assert.equal(h.w.document.querySelector('.node-document-panel'),panel);assert.equal(body.scrollTop,100);assert.equal(view.outputView.surface.image,image);
  setNodeDocumentation(p,'measure','新的自由文档。');view.render();assert.match(h.w.document.querySelector('.node-document-panel').textContent,/新的自由文档/);assert.equal(view.outputView.surface.image,image);
  h.w.document.querySelector('.node-document-panel header button').click();assert.equal(h.w.document.querySelector('.node-document-panel'),null);assert.equal(view.outputView.surface.image,image);
 }finally{h.close();}
});

test('illustrated node article uses isolated diagrams and its controls update the explanation',async()=>{
 const article=await fs.readFile(path.join(desktop,'agent-packages/agentcv-cv/skills/cv/references/node-documentation-example.md'),'utf8');
 const {createHarness}=require('./workflow-ui-harness.cjs'),h=await createHarness();
 try{
  const scheme=plan();scheme.operatorGraph.nodes[0].documentation=article;
  assert.equal(compileScheme(scheme).ok,true);
  h.api.project.data.purposeScheme=h.w.JSON.parse(JSON.stringify(scheme));await h.api.go(6);await h.tick();
  const view=h.api.inquiryView;view.outputView.focus('measure');view.render();view.programFlow.openEvidence('scheme::measure');
  const panel=h.w.document.querySelector('.node-document-panel'),frames=panel.querySelectorAll('iframe');
  assert.equal(frames.length,2);assert.equal(panel.querySelectorAll('script,img').length,0,'visual source must not enter the host document');
  assert.equal(panel.querySelectorAll('table').length,1,'tables remain in the reading flow');
  assert.ok([...frames].every(frame=>frame.getAttribute('sandbox')==='allow-scripts'));
  const exported=buildNodeDocumentationPage(scheme.operatorGraph.nodes[0],{document:h.w.document});
  assert.match(exported,/@media print/);assert.match(exported,/window.print/);
  const exportedDOM=new h.w.DOMParser().parseFromString(exported,'text/html');
  assert.equal(exportedDOM.querySelectorAll('main iframe').length,2);
  assert.equal(exportedDOM.querySelectorAll('main table').length,1);
  assert.equal(exportedDOM.querySelectorAll('main script').length,0);

  const sha = 'a'.repeat(64);
  const missingSha = 'b'.repeat(64);
  const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const figNode = {
   title: '固定样本说明',
   documentation: `固定参考图说明。\n\n![原图搜索范围](agentcv-figure:${sha})\n\n![缺失样例](agentcv-figure:${missingSha})\n\n![远程图不加载](https://example.com/nope.png)`,
  };
  const figHtml = buildNodeDocumentationPage(figNode, {
   document: h.w.document,
   resources: [{sha256: sha, name: 'seed.png', mime: 'image/png', size: 68, dataURL: pngDataUrl}],
  });
  const figDom = new h.w.DOMParser().parseFromString(figHtml, 'text/html');
  const imgs = figDom.querySelectorAll('main figure img');
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].getAttribute('src'), pngDataUrl);
  assert.equal(imgs[0].getAttribute('alt'), '原图搜索范围');
  assert.match(figDom.querySelector('main').textContent, /固定样本配图缺失 · bbbbbbbbbbbb/);
  assert.match(figDom.querySelector('main').textContent, /\[图片：远程图不加载\]/);

  const {JSDOM}=require('../../qa/node_modules/jsdom');
  const demo=new JSDOM([...frames].find(frame=>frame.title.startsWith('互动示意')).srcdoc,{runScripts:'dangerously'});
  try{
   const doc=demo.window.document,slider=doc.getElementById('dx');
   assert.match(doc.getElementById('reading').textContent,/25.0 px/);
   slider.value='70';slider.dispatchEvent(new demo.window.Event('input'));
   assert.match(doc.getElementById('reading').textContent,/-40.0 px/);
   doc.getElementById('reset').click();assert.match(doc.getElementById('reading').textContent,/25.0 px/);
  }finally{demo.window.close();}
  assert.ok([...panel.querySelectorAll('button')].some(b=>b.textContent==='动画模式'));
  const source=buildNodeAnimationPage(scheme.operatorGraph.nodes[0],{document:h.w.document});
  let scheduled=null,time=0;
  const evidence=new JSDOM(source,{runScripts:'dangerously',pretendToBeVisual:true,beforeParse(win){win.requestAnimationFrame=fn=>{scheduled=fn;return 1};win.cancelAnimationFrame=()=>{scheduled=null};}});
  try{
   const doc=evidence.window.document,root=doc.getElementById('demo'),stats=()=>[...doc.querySelectorAll('.stats')],click=selector=>doc.querySelector(selector).click();
   assert.equal(doc.querySelectorAll('svg image').length,2);
   assert.ok([...doc.querySelectorAll('svg image')].every(n=>n.getAttribute('href').startsWith('data:image/jpeg;base64,')));
   assert.equal(root.dataset.side,'1');assert.equal(root.dataset.phase,'3');
   assert.match(stats()[1].textContent,/844/);assert.match(stats()[1].textContent,/885/);
   click('button[data-side="0"]');
   const progress=doc.getElementById('progress');progress.value=70;progress.dispatchEvent(new evidence.window.Event('input'));
   assert.equal(root.dataset.phase,'1');assert.ok(stats().every(n=>n.dataset.sample==='70'&&n.dataset.side==='0'));
   assert.match(stats()[0].textContent,/y=262 px/);assert.match(stats()[1].textContent,/y=298 px/);
   const probe=doc.querySelector('#normal .probe').getAttribute('y1');
   progress.value=90;progress.dispatchEvent(new evidence.window.Event('input'));assert.notEqual(doc.querySelector('#normal .probe').getAttribute('y1'),probe);
   click('#next');assert.equal(root.dataset.phase,'2');click('#next');assert.equal(root.dataset.phase,'3');click('#next');assert.equal(root.dataset.phase,'4');assert.match(stats()[1].textContent,/[細细]化[後后] lid/);
   click('#restart');assert.equal(root.dataset.side,'0');assert.equal(root.dataset.phase,'0');assert.ok(scheduled);
   const step=()=>{const fn=scheduled;scheduled=null;time+=100;fn(time)};
   for(let i=0;i<21;i++)step();assert.equal(root.dataset.phase,'1');
   for(let i=0;i<10;i++)step();assert.ok(+root.dataset.sample>0);assert.ok(stats().every(n=>n.dataset.sample===root.dataset.sample));
   click('#play');assert.equal(scheduled,null);assert.equal(doc.getElementById('play').getAttribute('aria-pressed'),'false');
   click('button[data-side="3"]');assert.equal(root.dataset.side,'3');click('#previous');assert.equal(root.dataset.phase,'0');
  }finally{evidence.window.close();}
 }finally{h.close();}
});
