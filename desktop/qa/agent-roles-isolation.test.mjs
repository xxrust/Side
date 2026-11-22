import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {
  AGENT_ROLES,
  normalizeAgentRole,
  roleDescriptor,
  isToolAllowedForRole,
  filterToolsForRole,
  rolePromptSection
} from '../scripts/agent-roles.mjs';
import {createRoleMascot} from '../src/agent-role-avatars.js';
import {agentTools} from '../src/agent-contract.js';
import {Workspace} from '../src/workspace.js';
import {Agent} from '../src/agent.js';

const {JSDOM}=createRequire(new URL('../../qa/package.json',import.meta.url))('jsdom');
const {createHarness}=createRequire(import.meta.url)('./workflow-ui-harness.cjs');

test('agent-roles defines two distinct specialists with strict Ontology vs Algorithm tool boundaries',()=>{
  assert.equal(AGENT_ROLES.ontology.nickname,'十本道');
  assert.equal(AGENT_ROLES.algorithm.nickname,'蒜你狠');
  assert.equal(normalizeAgentRole('ontology'),'ontology');
  assert.equal(normalizeAgentRole('algorithm'),'algorithm');
  assert.equal(normalizeAgentRole('unexpected'),'all');
  assert.equal(roleDescriptor('ontology')?.label,'本体顾问');
  assert.equal(roleDescriptor('algorithm')?.label,'算法工程师');
  assert.equal(roleDescriptor('other'),null);

  for(const tool of [
    'get_project_understanding','propose_project_understanding',
    'get_understanding_observations','record_understanding_observation',
    'get_canvas_consultations','apply_canvas_consultation',
    'get_project_acceptance','propose_project_acceptance',
    'propose_label','propose_check','get_purpose_scheme','get_visual_context'
  ]){
    assert.equal(isToolAllowedForRole('ontology',tool),true,`ontology must allow ${tool}`);
  }
  for(const tool of [
    'run_algorithm','set_purpose_scheme','adopt_purpose_scheme',
    'run_dataset_scheme','validate_purpose_scheme','run_edge_search','install_algorithm_packages'
  ]){
    assert.equal(isToolAllowedForRole('ontology',tool),false,`ontology must block ${tool}`);
  }

  for(const tool of [
    'get_project_understanding','get_project_acceptance','get_canvas_consultations',
    'bind_scheme_understanding','run_algorithm','set_purpose_scheme','adopt_purpose_scheme','run_dataset_scheme'
  ]){
    assert.equal(isToolAllowedForRole('algorithm',tool),true,`algorithm must allow ${tool}`);
  }
  for(const tool of [
    'propose_project_understanding','record_understanding_observation',
    'propose_project_acceptance','apply_canvas_consultation','propose_label','propose_check'
  ]){
    assert.equal(isToolAllowedForRole('algorithm',tool),false,`algorithm must block ${tool}`);
  }

  const allNames=new Set(agentTools.map(t=>t.function.name));
  const ontologySet=new Set(filterToolsForRole('ontology',agentTools).map(t=>t.function.name));
  const algorithmSet=new Set(filterToolsForRole('algorithm',agentTools).map(t=>t.function.name));
  assert.equal(filterToolsForRole('all',agentTools).length,agentTools.length);
  assert.ok(ontologySet.size>20&&ontologySet.size<allNames.size);
  assert.equal(ontologySet.has('run_algorithm'),false);
  assert.equal(algorithmSet.has('propose_project_understanding'),false);
  assert.equal(algorithmSet.has('run_algorithm'),true);
  assert.match(rolePromptSection('ontology'),/本体顾问（十本道）/);
  assert.match(rolePromptSection('algorithm'),/算法工程师（蒜你狠）/);
});

test('Agent runtime enforces role tool isolation, separate thread keys, and legacy role:all compatibility',async()=>{
  const project=new Workspace();
  const wired=[];
  const executed=[];
  const agent=new Agent(project,{
    page:()=>0,
    locked:()=>false,
    update(){},
    activity(){},
    reference:()=>null,
    settings(){},
    runAlgorithm:async args=>{executed.push(['runAlgorithm',args]);return {ok:true};}
  });
  agent.connected=true;
  agent.provider='openai';
  agent.model='gpt-5.4';
  agent.wire=async cmd=>{wired.push(cmd);};

  // Legacy mode when setRole has not been called keeps bare threadId and no agent_role
  assert.equal(agent.role(),'all');
  assert.equal(agent.turnRole,'all');
  await agent.send('未分工相容检查');
  const legacyPrompt=wired.find(c=>c.type==='prompt');
  assert.ok(legacyPrompt);
  assert.equal('agent_role' in legacyPrompt,false);
  assert.equal(legacyPrompt.thread_id,project.data.agentConversationId||'main');
  await agent.event({type:'turn_end',turn:agent.turn});

  // Switch to Ontology role
  wired.length=0;
  agent.setRole('ontology');
  await agent.send('定义未焊缺陷');
  const ontoPrompt=wired.find(c=>c.type==='prompt');
  assert.equal(ontoPrompt.agent_role,'ontology');
  assert.ok(ontoPrompt.thread_id.endsWith(':role:ontology'));
  assert.ok(ontoPrompt.session_key.endsWith(':role:ontology'));
  assert.equal(project.data.chat.at(-1).agentRole,'ontology');

  // Ontology must reject run_algorithm
  await agent.event({type:'tool_request',turn:agent.turn,id:'onto-tool-1',name:'run_algorithm',args:{mode:'draft'}});
  const ontoForbidden=wired.find(c=>c.type==='tool_response'&&c.id==='onto-tool-1');
  assert.match(String(ontoForbidden?.result?.error||''),/无权限/);
  assert.equal(ontoForbidden?.result?.code,'ROLE_TOOL_FORBIDDEN');
  assert.equal(executed.length,0);
  await agent.event({type:'turn_end',turn:agent.turn});

  // Switch to Algorithm role -> isolated thread_id & session_key
  wired.length=0;
  agent.setRole('algorithm');
  await agent.send('设计焊缝边缘梯度算子');
  const algoPrompt=wired.find(c=>c.type==='prompt');
  assert.equal(algoPrompt.agent_role,'algorithm');
  assert.ok(algoPrompt.thread_id.endsWith(':role:algorithm'));
  assert.ok(algoPrompt.session_key.endsWith(':role:algorithm'));
  assert.notEqual(algoPrompt.thread_id,ontoPrompt.thread_id);
  assert.equal(project.data.chat.at(-1).agentRole,'algorithm');

  // Algorithm must reject ontology mutation tools
  for(const [idx,forbiddenTool] of ['propose_project_understanding','apply_canvas_consultation','propose_label'].entries()){
    await agent.event({type:'tool_request',turn:agent.turn,id:`algo-tool-${idx}`,name:forbiddenTool,args:{}});
    const resp=wired.find(c=>c.type==='tool_response'&&c.id===`algo-tool-${idx}`);
    assert.match(String(resp?.result?.error||''),/无权限/,forbiddenTool);
    assert.equal(resp?.result?.code,'ROLE_TOOL_FORBIDDEN',forbiddenTool);
  }
  await agent.event({type:'turn_end',turn:agent.turn});
});

test('bridges and tauri bundle wire agent-roles.mjs for packaged runtime parity',async()=>{
  const tauriConf=JSON.parse(await fs.readFile(new URL('../src-tauri/tauri.conf.json',import.meta.url),'utf8'));
  assert.equal(tauriConf.bundle?.resources?.['../scripts/agent-roles.mjs'],'bridge/agent-roles.mjs');

  const codexBridge=await fs.readFile(new URL('../scripts/codex-bridge.mjs',import.meta.url),'utf8');
  const piBridge=await fs.readFile(new URL('../scripts/pi-bridge.mjs',import.meta.url),'utf8');
  assert.match(codexBridge,/isToolAllowedForRole/);
  for(const [name,src] of [['codex-bridge.mjs',codexBridge],['pi-bridge.mjs',piBridge]]){
    assert.match(src,/agent-roles\.mjs/,name);
    assert.match(src,/normalizeAgentRole/,name);
    assert.match(src,/rolePromptSection/,name);
    assert.match(src,/filterToolsForRole/,name);
  }
});

test('desktop/index.html keeps brand crab intact and provides distinct static mascots for Ontology vs Algorithm',async()=>{
  const html=await fs.readFile(new URL('../index.html',import.meta.url),'utf8');
  const dom=new JSDOM(html);
  const {document}=dom.window;
  globalThis.document=document;
  try{
    assert.ok(document.querySelector('.brand-mark img'),'left rail crab logo must stay untouched');
    assert.ok(document.getElementById('agentRoleTabs'));
    assert.ok(document.getElementById('roleTabOntology'));
    assert.ok(document.getElementById('roleTabAlgorithm'));
    assert.ok(document.getElementById('agentRoleMascot'));
    assert.ok(document.getElementById('agentRoleTitle'));
    assert.ok(document.getElementById('agentRoleTagline'));
    assert.ok(document.getElementById('agentRoleHandoff'));

    const ontoMascotWrap=createRoleMascot('ontology',{size:46});
    const algoMascotWrap=createRoleMascot('algorithm',{size:46});
    assert.ok(ontoMascotWrap.classList.contains('role-mascot-ontology'));
    assert.ok(algoMascotWrap.classList.contains('role-mascot-algorithm'));
    assert.ok(ontoMascotWrap.querySelector('img'));
    assert.ok(algoMascotWrap.querySelector('img'));
    assert.notEqual(ontoMascotWrap.querySelector('img').src,algoMascotWrap.querySelector('img').src);
  }finally{
    delete globalThis.document;
    dom.window.close();
  }
});

test('UI role tabs isolate conversations, preserve per-role drafts, render distinct mascots, auto-route ontology actions, and generate structured handoff briefs',async()=>{
  const realHtml=await fs.readFile(new URL('../index.html',import.meta.url),'utf8');
  const realDoc=new JSDOM(realHtml).window.document;
  const realRoleHeaderHtml=realDoc.querySelector('.agent-panel > header')?.outerHTML;
  assert.ok(realRoleHeaderHtml,'real index.html must contain .agent-panel > header');

  const h=await createHarness();
  try{
    await h.api.startupReady;
    const d=h.w.document;
    // Inject the real role header from desktop/index.html into harness .agent-panel header
    const panelHeader=d.querySelector('.agent-panel > header');
    panelHeader.outerHTML=realRoleHeaderHtml;

    h.api.setAgentRole('ontology');
    await h.tick();

    const ontoTab=d.getElementById('roleTabOntology');
    const algoTab=d.getElementById('roleTabAlgorithm');
    assert.equal(ontoTab.getAttribute('aria-selected'),'true');
    assert.equal(algoTab.getAttribute('aria-selected'),'false');
    assert.ok(ontoTab.querySelector('.role-mascot-ontology img'));
    assert.ok(algoTab.querySelector('.role-mascot-algorithm img'));
    assert.ok(d.querySelector('#agentRoleMascot .role-mascot-ontology img'));
    assert.match(d.getElementById('agentRoleTitle').textContent,/十本道 · 本体顾问/);

    // Seed per-role messages into project chat
    h.api.project.data.chat=[
      {role:'user',text:'确认未焊是焊缝断开且亮带宽度不足',at:'10:00',agentRole:'ontology'},
      {role:'assistant',text:'已整理为未焊定义待你核对。',at:'10:01',agentRole:'ontology'},
      {role:'user',text:'请改用四边梯度峰检测',at:'10:02',agentRole:'algorithm'},
      {role:'assistant',text:'已建立候选方案并重跑 33 张图集。',at:'10:03',agentRole:'algorithm'}
    ];
    h.api.render();await h.tick();

    // Ontology view shows only ontology messages with mint mascot header
    let messagesText=d.getElementById('messages').textContent;
    assert.match(messagesText,/确认未焊/);
    assert.doesNotMatch(messagesText,/四边梯度峰/);
    assert.ok(d.querySelector('.message.assistant[data-agent-role="ontology"] .role-mascot-ontology img'));

    // Draft in Ontology composer is preserved across role switches
    const input=d.getElementById('chatInput');
    input.value='补充：亮带宽度需由人工图例复核';
    input.dispatchEvent(new h.w.Event('input',{bubbles:true}));

    algoTab.click();await h.tick();
    assert.equal(h.api.agentRole(),'algorithm');
    assert.equal(algoTab.getAttribute('aria-selected'),'true');
    assert.ok(d.querySelector('#agentRoleMascot .role-mascot-algorithm img'));
    assert.match(d.getElementById('agentRoleTitle').textContent,/蒜你狠 · 算法工程师/);
    assert.equal(input.value,'');

    messagesText=d.getElementById('messages').textContent;
    assert.match(messagesText,/四边梯度峰/);
    assert.doesNotMatch(messagesText,/确认未焊/);
    assert.ok(d.querySelector('.message.assistant[data-agent-role="algorithm"] .role-mascot-algorithm img'));

    input.value='测试算子耗时上限 500ms';
    input.dispatchEvent(new h.w.Event('input',{bubbles:true}));

    // Switching back to Ontology restores its draft cleanly, then clearing allows quote fill
    ontoTab.click();await h.tick();
    assert.equal(input.value,'补充：亮带宽度需由人工图例复核');
    input.value='';
    input.dispatchEvent(new h.w.Event('input',{bubbles:true}));

    // Confirm an understanding revision so handoff builds structured consensus brief
    const proposal=h.api.project.proposeUnderstanding({
      goal:'检查电池盖焊缝良品与未焊／歪斜不良',
      sources:[{id:'s1',kind:'human',ref:'human-spec',text:'人工确认三分类：良品、未焊、歪斜'}],
      objects:[{id:'o1',name:'焊缝区域',description:'四边焊道',state:'known',sourceIds:['s1']}],
      relations:[],quantities:[],defects:[],conditions:[],questions:[]
    },{expectedRevision:0,reason:'定案交接测试'});
    h.api.project.confirmUnderstanding(proposal.id);
    h.api.render();await h.tick();

    // Handoff from Ontology -> Algorithm populates structured brief & switches tab
    d.getElementById('agentRoleHandoff').click();await h.tick();
    assert.equal(h.api.agentRole(),'algorithm');
    assert.match(input.value,/来自本体顾问的规格交接/);
    assert.match(input.value,/检查电池盖焊缝良品与未焊／歪斜不良/);
    assert.match(input.value,/get_project_understanding/);

    // Contextual auto-routing: opening 共同理解 -> 请 Agent 整理 updates/switches back to Ontology
    d.querySelector('[data-project-panel="understanding"]').click();await h.tick();
    const askOntoBtn=[...d.querySelectorAll('.project-understanding button')].find(b=>/请 Agent/.test(b.textContent));
    assert.ok(askOntoBtn);
    askOntoBtn.click();await h.tick();
    assert.equal(h.api.agentRole(),'ontology');
    assert.match(input.value,/propose_project_understanding/);

    // Reverse contextual auto-routing: asking about program_flow switches automatically to Algorithm
    input.value='';
    input.dispatchEvent(new h.w.Event('input',{bubbles:true}));
    h.api.inquiryView.onAsk?.({text:'检查未焊支路梯度峰门槛',reference:{kind:'program_flow',scope:'node',title:'未焊支路',graph:{nodes:[],edges:[]}}});
    await h.tick();
    assert.equal(h.api.agentRole(),'algorithm');
    assert.match(input.value,/未焊支路梯度峰门槛/);
    assert.deepEqual(h.errors,[]);
  }finally{
    h.close();
  }
});

test('booting real desktop/index.html initializes project rail, main ontology hub, role welcome card, and unclipped panel grid without TDZ crash',async()=>{
  const esbuild=createRequire(import.meta.url)('esbuild');
  const {createCanvas,Image:NativeImage}=createRequire(new URL('../../qa/package.json',import.meta.url))('@napi-rs/canvas');
  const path=await import('node:path');
  const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
  const html=await fs.readFile(new URL('../index.html',import.meta.url),'utf8');
  const css=await fs.readFile(new URL('../src/side-theme.css',import.meta.url),'utf8');
  assert.match(css,/\.agent-panel\{[^}]*grid-template-rows:auto auto minmax\(0,1fr\) auto auto auto/);

  const errors=[];
  const dom=new JSDOM(html,{url:'http://localhost:1420',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;
  w.addEventListener('error',e=>errors.push(e.message||String(e.error)));
  w.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  const nativeCanvas=new WeakMap();
  w.Image=NativeImage;
  w.HTMLCanvasElement.prototype.getContext=function(type){let c=nativeCanvas.get(this);if(!c||c.width!==this.width||c.height!==this.height){c=createCanvas(this.width||1,this.height||1);nativeCanvas.set(this,c)}return c.getContext(type);};
  w.HTMLCanvasElement.prototype.toDataURL=function(t){this.getContext('2d');return nativeCanvas.get(this).toDataURL(t)};
  w.ResizeObserver=class{observe(){}disconnect(){}};
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
  w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new w.Event('close'))};
  w.structuredClone=structuredClone;
  const {webcrypto}=await import('node:crypto');
  Object.defineProperty(w.crypto,'subtle',{value:webcrypto.subtle});
  const board=w.document.getElementById('board');
  board.getBoundingClientRect=()=>({left:0,top:0,width:1000,height:650});
  w.__native={invoke:async()=>{throw Error('Native connector not available in DOM test')},isTauri:()=>false,listen:async()=>()=>{}};
  const built=await esbuild.build({
    stdin:{contents:"import './src/app.js';",resolveDir:root},
    bundle:true,write:false,format:'iife',platform:'browser',loader:{'.css':'empty'},target:'es2022',logLevel:'silent',
    define:{'import.meta.env':JSON.stringify({VITE_INSPECTION_QA:'0'}),'import.meta.url':JSON.stringify('file://'+path.join(root,'src/app.js'))},
    plugins:[{name:'native-dom-test',setup(build){
      build.onResolve({filter:/^@tauri-apps\/api\//},args=>({path:args.path,namespace:'native-dom-test'}));
      build.onLoad({filter:/.*/,namespace:'native-dom-test'},()=>({contents:'export const getIdentifier=async()=>"studio.agentcv.dom-test";export class Channel{constructor(fn){this.onmessage=fn;}}export const invoke=(...a)=>window.__native.invoke(...a);export const isTauri=()=>window.__native.isTauri();export const listen=(...a)=>window.__native.listen(...a);export const getCurrentWindow=()=>({onCloseRequested:async()=>()=>{},destroy:async()=>{}});'}));
    }}]
  });
  try{
    w.eval(built.outputFiles[0].text);
    await new Promise(resolve=>setTimeout(resolve,25));
    await w.AgentCVDesktop.startupReady;
    await new Promise(resolve=>setTimeout(resolve,25));
    const d=w.document;
    assert.deepEqual(errors,[]);
    assert.equal(d.getElementById('openVisualInquiry'),null,'app.js must execute past line 445 and mount project rail');
    assert.ok(d.querySelector('.project-topbar'));
    assert.ok(d.querySelector('[data-project-panel="understanding"]'));
    assert.equal(d.getElementById('mainOntologyHub').hidden,false);
    assert.equal(d.getElementById('agentContext').textContent,'目前：项目画板');
    assert.ok(d.querySelector('#messages .chat-welcome.is-role-welcome[data-agent-role="ontology"]'),'welcome card must render in #messages on first boot');
    assert.match(d.querySelector('#messages .chat-welcome h3').textContent,/十本道 · 本体顾问/);

    d.getElementById('roleTabAlgorithm').click();
    assert.ok(d.querySelector('#messages .chat-welcome.is-role-welcome[data-agent-role="algorithm"]'));
    assert.match(d.querySelector('#messages .chat-welcome h3').textContent,/蒜你狠 · 算法工程师/);
    assert.ok(d.querySelector('#agentRoleMascot .role-mascot-algorithm img'));
    await new Promise(resolve=>setTimeout(resolve,20));
  }finally{
    w.close();
  }
});
