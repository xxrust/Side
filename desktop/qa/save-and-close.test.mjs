import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {createHarness}=createRequire(import.meta.url)('./workflow-ui-harness.cjs');

async function harness(save){
 const h=await createHarness();await h.api.startupReady;h.w.__native.isTauri=()=>true;
 const calls=[];h.w.__native.invoke=async(name,args)=>{calls.push(name);if(name==='save_project_document')return save(args);if(name==='flush_inspection_archive')return {items:[]};return null;};
 h.api.project.dirty=true;h.$('closeDialog').showModal();return {...h,calls};
}

for(const failure of ['原圖資產讀取失敗',new Error('磁碟寫入失敗')])test('save-and-close shows the native failure and can retry: '+String(failure),async()=>{
 let fail=true;const h=await harness(()=>{if(fail)throw failure;return '/tmp/save-close-regression.agentcv';});
 try{
  await h.$('saveAndClose').onclick();
  assert.equal(h.$('closeDialog').open,true);assert.equal(h.api.project.dirty,true);
  assert.match(h.$('closeError').textContent,new RegExp(typeof failure==='string'?failure:failure.message));
  assert.equal(h.calls.includes('complete_app_exit'),false);
  for(const id of ['saveAndClose','discardAndClose','cancelClose'])assert.equal(h.$(id).disabled,false);
  fail=false;await h.$('saveAndClose').onclick();
  assert.equal(h.$('closeDialog').open,false);assert.equal(h.api.project.dirty,false);
  assert.equal(h.calls.filter(name=>name==='complete_app_exit').length,1);
 }finally{h.close();}
});

test('save cancellation keeps edits and explains why the application remains open',async()=>{
 const h=await harness(()=>null);try{
  await h.$('saveAndClose').onclick();assert.equal(h.$('closeDialog').open,true);assert.equal(h.api.project.dirty,true);
  assert.match(h.$('closeError').textContent,/已取消保存/);assert.equal(h.calls.includes('complete_app_exit'),false);
 }finally{h.close();}
});

test('a second exit click cannot start another save or discard edits during a pending write',async()=>{
 let release,started;const began=new Promise(resolve=>started=resolve),h=await harness(()=>{started();return new Promise(resolve=>release=resolve);});
 try{
  const first=h.$('saveAndClose').onclick();await began;
  assert.equal(h.$('closeDialog').open,true);
  for(const id of ['saveAndClose','discardAndClose','cancelClose'])assert.equal(h.$(id).disabled,true);
  await h.$('saveAndClose').onclick();assert.equal(h.calls.filter(name=>name==='save_project_document').length,1);
  release('/tmp/save-close-regression.agentcv');await first;
  assert.equal(h.$('closeDialog').open,false);assert.equal(h.calls.filter(name=>name==='complete_app_exit').length,1);
 }finally{h.close();}
});
