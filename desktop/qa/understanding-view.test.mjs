import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {content,plan} from './understanding-fixture.mjs';
import {bindSchemeUnderstanding} from '../src/semantic-scheme.js';
import {schemeFingerprint} from '../src/purpose-compiler.js';
const {createHarness}=createRequire(import.meta.url)('./workflow-ui-harness.cjs');
const button=(root,label)=>[...root.querySelectorAll('button')].find(b=>b.textContent===label);

test('reachable project panel presents the same proposed meaning and human approval creates the saved revision',async()=>{
 const h=await createHarness();try{
  const p=h.api.project,proposal=p.proposeUnderstanding(h.w.JSON.parse(JSON.stringify(content())),{expectedRevision:0,reason:'先核对对象和相对位置'});
  h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();let panel=h.w.document.querySelector('.project-understanding');assert.ok(panel);assert.equal(p.data.understanding.current,null);assert.ok(panel.textContent.includes(content().goal));assert.ok(panel.textContent.includes(content().sources[0].text));assert.equal(panel.querySelectorAll('select').length,0);
  button(panel,'我已看懂并确认这份理解').click();await h.tick();assert.equal(p.data.understanding.current.proposalId,proposal.id);assert.equal(p.data.understanding.revision,1);panel=h.w.document.querySelector('.project-understanding');assert.ok(panel.textContent.includes('目前已核对第 1 版'));
  button(panel,'修改记录').click();await h.tick();assert.ok(h.w.document.querySelector('.project-understanding details').textContent.includes('先核对对象和相对位置'));assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('manual plain-language editing preserves typed content across added fields and saves a source-bound draft',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();button(h.w.document,'自己补充或修改').click();await h.tick();
  const fill=(label,value)=>{const input=h.w.document.querySelector(`[aria-label="${label}"]`);input.value=value;input.dispatchEvent(new h.w.Event('input',{bubbles:true}));};
  fill('要完成什么检测','确认上盖有没有偏出底座。');button(h.w.document,'新增对象').click();await h.tick();assert.equal(h.w.document.querySelector('[aria-label="要完成什么检测"]').value,'确认上盖有没有偏出底座。');fill('对象名称','上盖');fill('对象说明','盖在上方的金属零件。');fill('为什么这样修改','先说清楚哪一个是上盖。');
  h.w.document.querySelector('.project-understanding form').dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await h.tick();assert.equal(p.data.understanding.pending.content.objects[0].description,'盖在上方的金属零件。');const c=p.data.understanding.pending.content;assert.ok(c.sources.some(s=>c.objects[0].sourceIds.includes(s.id)&&s.kind==='human'&&s.text.includes('盖在上方')));assert.equal(p.data.understanding.current,null);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('a human can edit part ownership, condition references and unresolved questions using visible choices',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;p.confirmUnderstanding(p.proposeUnderstanding(h.w.JSON.parse(JSON.stringify(content())),{expectedRevision:0,reason:'QA准备可编辑的对象关系'}).id);
  h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();button(h.w.document,'自己补充或修改').click();await h.tick();
  const pick=(label,id,index=0)=>{const group=h.w.document.querySelectorAll(`[aria-label="${label}"]`)[index],choice=[...group.querySelectorAll('button')].find(b=>b.dataset.value===id);assert.ok(choice);assert.equal(choice.getAttribute('aria-label'),choice.textContent);choice.click();};
  pick('它是哪个对象的一部分','base');pick('这项说明和哪些内容有关','base');
  button(h.w.document,'新增问题').click();await h.tick();
  for(const [label,value]of [['问题名称','遮住时怎么确认'],['问题说明','底座边被遮住时，需要另外核对它的位置。']]){const input=h.w.document.querySelector(`[aria-label="${label}"]`);input.value=value;input.dispatchEvent(new h.w.Event('input',{bubbles:true}));}
  pick('这项说明和哪些内容有关','inside',1);
  h.w.document.querySelector('.project-understanding form').dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await h.tick();
  const draft=p.data.understanding.pending.content;assert.equal(draft.objects[0].parentId,'base');assert.ok(draft.conditions[0].aboutIds.includes('base'));assert.deepEqual([...draft.questions[0].aboutIds],['inside']);assert.equal(draft.questions[0].state,'unresolved');assert.equal(p.data.understanding.revision,1);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('experience and release panels show missing evidence without creating human decisions',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;h.w.document.querySelector('[data-project-panel="experience"]').click();await h.tick();assert.match(h.w.document.querySelector('.project-understanding').textContent,/目前还没有工程经验/);
  h.w.document.querySelector('[data-project-panel="release"]').click();await h.tick();let panel=h.w.document.querySelector('.project-understanding');assert.match(panel.textContent,/发布前还有需要核对/);assert.equal(panel.querySelectorAll('select').length,0);
  button(panel,'现场与回退').click();await h.tick();panel=h.w.document.querySelector('.project-understanding');assert.match(panel.textContent,/先完成一个软件发布版本/);assert.equal(p.data.releaseWorkspace,undefined);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('an unloaded computed image never displays the original as its reviewed result',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;p.confirmUnderstanding(p.proposeUnderstanding(h.w.JSON.parse(JSON.stringify(content())),{expectedRevision:0,reason:'QA证据缺图测试'}).id);
  const scheme=plan();scheme.operatorGraph.nodes[0].expected_outputs.push({id:'overlay',type:'image',meaning:{aboutIds:['lid'],role:'observation'}});p.data.purposeScheme=h.w.JSON.parse(JSON.stringify(bindSchemeUnderstanding(p,scheme)));
  p.data.images=[{id:'qa-image',name:'QA原图',contentSha256:'a'.repeat(64),width:32,height:32}];p.data.algorithmRuns=[{runId:'qa-image-run',schemeNodeId:'measure',mode:'scheme',status:'SUCCEEDED',sourceBinding:{schemeFingerprint:schemeFingerprint(p.purposeScheme),images:[{imageId:'qa-image',contentSha256:'a'.repeat(64)}]},artifacts:[{id:'overlay',type:'image',sha256:'b'.repeat(64)}]}];
  p.recordUnderstandingObservation({aboutId:'lid',kind:'visible',explanation:'QA引用一张尚未载入的实算图',limitations:'只检查缺图处理，不验证图像内容',evidence:{kind:'artifact',runId:'qa-image-run',artifactId:'overlay'}});p.data.algorithmRuns=[];
  h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();button(h.w.document,'看图核对').click();await h.tick();button(h.w.document,'查看这份图像依据').click();await h.tick();
  const evidence=h.w.document.querySelector('.understanding-evidence');assert.match(evidence.textContent,/实算图尚未载入/);assert.equal(evidence.querySelector('img'),null);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});

test('understanding panel opens directly into undiscussed vs discussed ledger with project facts even before understanding revision 1',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;
  p.data.images=[
   {id:'g1',name:'good_1.bmp',width:32,height:32,sourceMeaning:{actor:'human',fields:{category:'GOOD'}},expected:{categoryIds:['GOOD'],categoryQuality:'good'}},
   {id:'u1',name:'unweld_1.bmp',width:32,height:32,sourceMeaning:{actor:'human',fields:{category:'未焊'}},expected:{categoryIds:['UNWELD'],categoryQuality:'bad'}}
  ];
  p.data.purposeScheme={
   id:'lid-scheme',
   execution:{unit:'workpiece',dataContracts:'legacy',inputSlots:[{id:'image',required:true}],timingRequirement:{maxUnitMs:500,provenance:{type:'human',status:'confirmed',ref:'canvas-answer:1'}}},
   classificationSpec:{
    schema:'agentcv-classification-spec-1',id:'spec',provenance:[{type:'human',status:'confirmed',ref:'h'}],
    categories:[{id:'GOOD',label:'良品',quality:'good',evidence:[]},{id:'UNKNOWN',label:'待定',quality:'undetermined',evidence:[]}],
    metrics:[{id:'ok',type:'boolean'}],rules:[{id:'r-good',categoryId:'GOOD',when:{metric:'ok',equals:true}}],
    coverage:{policy:'fallback',fallbackCategoryId:'UNKNOWN'},missing:{NOT_FOUND:'UNKNOWN',MISSING:'UNKNOWN',SKIPPED:'UNKNOWN'},
    conflicts:{mode:'priority',priority:['r-good']},aggregation:{mode:'priority',priority:['UNKNOWN','GOOD']},fault:{exit:'FAULT'}
   },
   operatorGraph:{nodes:[{id:'unweld_analysis',title:'未焊带分析',disabled:true,code:'pass',expected_outputs:[{id:'o',type:'image',role:'result'}],justification:{tool:{reason:'t',expectedEvidence:[{kind:'artifact',type:'image',id:'o'}]},parameters:[],boundaries:[{condition:'c',check:{kind:'artifact',type:'image',id:'o'},onFailure:'UNKNOWN'}]}}],edges:[]},
   metricBindings:[{metric:'ok',nodeId:'unweld_analysis',path:'ok'}]
  };
  h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();
  const panel=h.w.document.querySelector('.project-understanding');
  assert.doesNotMatch(panel.textContent,/目前还没有共同理解/);
  assert.doesNotMatch(panel.textContent,/怎么一起做好检测/);
  const undiscussedSec=panel.querySelector('.understanding-ledger-section.is-undiscussed');
  const discussedSec=panel.querySelector('.understanding-ledger-section.is-discussed');
  assert.ok(undiscussedSec,'must surface undiscussed topics first');
  assert.ok(discussedSec,'must surface already-confirmed project facts');
  assert.match(undiscussedSec.textContent,/未焊/);
  assert.match(discussedSec.textContent,/500 ms/);
  assert.match(discussedSec.textContent,/GOOD 1 · 未焊 1/);
  // Clicking 补充 opens the editor jumped straight to that category without empty lecture screen
  const fillBtn=[...undiscussedSec.querySelectorAll('button')].find(b=>b.textContent==='补充');
  assert.ok(fillBtn);
  fillBtn.click();await h.tick();
  const livePanel=h.w.document.querySelector('.project-understanding');
  assert.ok(livePanel.querySelector('.understanding-editor-form'));
  assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});

test('main workspace displays core ontology bar and open consultations at a glance without opening side drawers',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;
  p.data.images=[{id:'g1',name:'good_1.bmp',width:32,height:32,sourceMeaning:{actor:'human',fields:{category:'GOOD'}},expected:{categoryIds:['GOOD'],categoryQuality:'good'}}];
  p.data.purposeScheme={
   id:'lid-scheme',
   execution:{unit:'workpiece',dataContracts:'legacy',inputSlots:[{id:'image',required:true}]},
   classificationSpec:{
    schema:'agentcv-classification-spec-1',id:'spec',provenance:[{type:'human',status:'confirmed',ref:'h'}],
    categories:[{id:'GOOD',label:'良品',quality:'good',evidence:[]},{id:'UNKNOWN',label:'待定',quality:'undetermined',evidence:[]}],
    metrics:[{id:'ok',type:'boolean'}],rules:[{id:'r-good',categoryId:'GOOD',when:{metric:'ok',equals:true}}],
    coverage:{policy:'fallback',fallbackCategoryId:'UNKNOWN'},missing:{NOT_FOUND:'UNKNOWN',MISSING:'UNKNOWN',SKIPPED:'UNKNOWN'},
    conflicts:{mode:'priority',priority:['r-good']},aggregation:{mode:'priority',priority:['UNKNOWN','GOOD']},fault:{exit:'FAULT'}
   },
   operatorGraph:{nodes:[{id:'objects',title:'定位',code:'pass',expected_outputs:[{id:'o',type:'image',role:'result'}],justification:{tool:{reason:'t',expectedEvidence:[{kind:'artifact',type:'image',id:'o'}]},parameters:[],boundaries:[{condition:'c',check:{kind:'artifact',type:'image',id:'o'},onFailure:'UNKNOWN'}]}}],edges:[]},
   metricBindings:[{metric:'ok',nodeId:'objects',path:'ok'}]
  };
  const board=p.ensureInquiry().boards[0],source=board.projectSpaces.sources[0];
  source.imageIds=['g1'];source.selectedImageId='g1';
  p.addCanvasCard(board.id,{kind:'consultation',sourceId:source.id});
  h.api.go(6);
  await h.tick();
  const hub=h.$('mainOntologyHub');
  assert.ok(hub,'#mainOntologyHub must exist on the main screen');
  assert.equal(hub.hidden,false);
  assert.match(hub.textContent,/项目本体/);
  assert.match(hub.textContent,/对象与关系/);
  assert.match(hub.textContent,/缺陷分类/);
  assert.match(hub.textContent,/此图像源的单件允许耗时是多少毫秒/);
  const answerBtn=button(hub,'立即回答');
  assert.ok(answerBtn,'open consultation must be directly answerable from main screen');
  answerBtn.click();await h.tick();
  const textarea=h.w.document.querySelector('[aria-label="人类规格回答"]');
  assert.ok(textarea);
  textarea.value='允许耗时500ms';
  const openForm=[...h.w.document.querySelectorAll('dialog[open] form')].at(-1);
  assert.ok(openForm);
  openForm.dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));
  await h.tick();
  await h.tick();
  assert.doesNotMatch(hub.textContent,/此图像源的单件允许耗时是多少毫秒/);
  assert.equal(p.purposeScheme.execution.timingRequirement.maxUnitMs,500);
  // Clicking ontology bar opens (and keeps open) the full ontology discussion panel
  const openBtn=hub.querySelector('.main-ontology-open');
  openBtn.click();await h.tick();
  assert.ok(h.w.document.querySelector('.project-understanding'));
  openBtn.click();await h.tick();
  assert.ok(h.w.document.querySelector('.project-understanding'),'clicking main ontology bar when open focuses panel rather than dismissing it');
  assert.equal(h.w.document.querySelector('[data-project-panel="understanding"] .rail-dock-label').textContent,'本体');
  assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
