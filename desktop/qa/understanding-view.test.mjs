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
  const p=h.api.project,proposal=p.proposeUnderstanding(h.w.JSON.parse(JSON.stringify(content())),{expectedRevision:0,reason:'先核對對象和相對位置'});
  h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();let panel=h.w.document.querySelector('.project-understanding');assert.ok(panel);assert.equal(p.data.understanding.current,null);assert.ok(panel.textContent.includes(content().goal));assert.ok(panel.textContent.includes(content().sources[0].text));assert.equal(panel.querySelectorAll('select').length,0);
  button(panel,'我已看懂並確認這份理解').click();await h.tick();assert.equal(p.data.understanding.current.proposalId,proposal.id);assert.equal(p.data.understanding.revision,1);panel=h.w.document.querySelector('.project-understanding');assert.ok(panel.textContent.includes('目前已核對第 1 版'));
  button(panel,'修改紀錄').click();await h.tick();assert.ok(h.w.document.querySelector('.project-understanding details').textContent.includes('先核對對象和相對位置'));assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('manual plain-language editing preserves typed content across added fields and saves a source-bound draft',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();button(h.w.document,'自己補充或修改').click();await h.tick();
  const fill=(label,value)=>{const input=h.w.document.querySelector(`[aria-label="${label}"]`);input.value=value;input.dispatchEvent(new h.w.Event('input',{bubbles:true}));};
  fill('要完成什麼檢測','確認上蓋有沒有偏出底座。');button(h.w.document,'新增對象').click();await h.tick();assert.equal(h.w.document.querySelector('[aria-label="要完成什麼檢測"]').value,'確認上蓋有沒有偏出底座。');fill('對象名稱','上蓋');fill('對象說明','蓋在上方的金屬零件。');fill('為什麼這樣修改','先說清楚哪一個是上蓋。');
  h.w.document.querySelector('.project-understanding form').dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await h.tick();assert.equal(p.data.understanding.pending.content.objects[0].description,'蓋在上方的金屬零件。');const c=p.data.understanding.pending.content;assert.ok(c.sources.some(s=>c.objects[0].sourceIds.includes(s.id)&&s.kind==='human'&&s.text.includes('蓋在上方')));assert.equal(p.data.understanding.current,null);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('a human can edit part ownership, condition references and unresolved questions using visible choices',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;p.confirmUnderstanding(p.proposeUnderstanding(h.w.JSON.parse(JSON.stringify(content())),{expectedRevision:0,reason:'QA準備可編輯的對象關係'}).id);
  h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();button(h.w.document,'自己補充或修改').click();await h.tick();
  const pick=(label,id,index=0)=>{const group=h.w.document.querySelectorAll(`[aria-label="${label}"]`)[index],choice=[...group.querySelectorAll('button')].find(b=>b.dataset.value===id);assert.ok(choice);assert.equal(choice.getAttribute('aria-label'),choice.textContent);choice.click();};
  pick('它是哪個對象的一部分','base');pick('這項說明和哪些內容有關','base');
  button(h.w.document,'新增問題').click();await h.tick();
  for(const [label,value]of [['問題名稱','遮住時怎麼確認'],['問題說明','底座邊被遮住時，需要另外核對它的位置。']]){const input=h.w.document.querySelector(`[aria-label="${label}"]`);input.value=value;input.dispatchEvent(new h.w.Event('input',{bubbles:true}));}
  pick('這項說明和哪些內容有關','inside',1);
  h.w.document.querySelector('.project-understanding form').dispatchEvent(new h.w.Event('submit',{bubbles:true,cancelable:true}));await h.tick();
  const draft=p.data.understanding.pending.content;assert.equal(draft.objects[0].parentId,'base');assert.ok(draft.conditions[0].aboutIds.includes('base'));assert.deepEqual([...draft.questions[0].aboutIds],['inside']);assert.equal(draft.questions[0].state,'unresolved');assert.equal(p.data.understanding.revision,1);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('experience and release panels show missing evidence without creating human decisions',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;h.w.document.querySelector('[data-project-panel="experience"]').click();await h.tick();assert.match(h.w.document.querySelector('.project-understanding').textContent,/目前還沒有工程經驗/);
  h.w.document.querySelector('[data-project-panel="release"]').click();await h.tick();let panel=h.w.document.querySelector('.project-understanding');assert.match(panel.textContent,/發布前還有需要核對/);assert.equal(panel.querySelectorAll('select').length,0);
  button(panel,'現場與回退').click();await h.tick();panel=h.w.document.querySelector('.project-understanding');assert.match(panel.textContent,/先完成一個軟體發布版本/);assert.equal(p.data.releaseWorkspace,undefined);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
test('an unloaded computed image never displays the original as its reviewed result',async()=>{
 const h=await createHarness();try{
  const p=h.api.project;p.confirmUnderstanding(p.proposeUnderstanding(h.w.JSON.parse(JSON.stringify(content())),{expectedRevision:0,reason:'QA證據缺圖測試'}).id);
  const scheme=plan();scheme.operatorGraph.nodes[0].expected_outputs.push({id:'overlay',type:'image',meaning:{aboutIds:['lid'],role:'observation'}});p.data.purposeScheme=h.w.JSON.parse(JSON.stringify(bindSchemeUnderstanding(p,scheme)));
  p.data.images=[{id:'qa-image',name:'QA原圖',contentSha256:'a'.repeat(64),width:32,height:32}];p.data.algorithmRuns=[{runId:'qa-image-run',schemeNodeId:'measure',mode:'scheme',status:'SUCCEEDED',sourceBinding:{schemeFingerprint:schemeFingerprint(p.purposeScheme),images:[{imageId:'qa-image',contentSha256:'a'.repeat(64)}]},artifacts:[{id:'overlay',type:'image',sha256:'b'.repeat(64)}]}];
  p.recordUnderstandingObservation({aboutId:'lid',kind:'visible',explanation:'QA引用一張尚未載入的實算圖',limitations:'只檢查缺圖處理，不驗證圖像內容',evidence:{kind:'artifact',runId:'qa-image-run',artifactId:'overlay'}});p.data.algorithmRuns=[];
  h.w.document.querySelector('[data-project-panel="understanding"]').click();await h.tick();button(h.w.document,'看圖核對').click();await h.tick();button(h.w.document,'查看這份圖像依據').click();await h.tick();
  const evidence=h.w.document.querySelector('.understanding-evidence');assert.match(evidence.textContent,/實算圖尚未載入/);assert.equal(evidence.querySelector('img'),null);assert.deepEqual(h.errors,[]);
 }finally{h.close();}
});
