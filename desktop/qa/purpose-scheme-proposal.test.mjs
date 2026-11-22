import test from 'node:test';
import assert from 'node:assert/strict';
import {Workspace} from '../src/workspace.js';

test('Agent scheme edits are durable proposals until a human adopts them',()=>{
  const project=new Workspace(),formal={id:'formal',operatorGraph:{nodes:[],edges:[]}},candidate={id:'candidate',operatorGraph:{nodes:[],edges:[]}};
  project.data.purposeScheme=formal;
  const result=project.setPurposeScheme(candidate,{actor:'agent'});
  assert.equal(result.status,'PENDING_REVIEW');
  assert.equal(project.purposeScheme.id,'formal');
  assert.equal(project.data.pendingPurposeScheme.proposalId,result.proposalId);
  assert.equal(project.data.events.at(-1).action,'purpose_scheme_proposed');
  const rejected=project.rejectPurposeSchemeProposal(result.proposalId,'测试拒绝');
  assert.equal(rejected.status,'REJECTED');
  assert.equal(project.data.pendingPurposeScheme,undefined);
  assert.equal(project.purposeScheme.id,'formal');
  assert.equal(project.data.lastRejectedPurposeScheme.reason,'测试拒绝');
});

test('a proposal cannot overwrite a formal scheme changed after it was created',()=>{
  const project=new Workspace(),formal={id:'formal',operatorGraph:{nodes:[],edges:[]}},candidate={id:'candidate',operatorGraph:{nodes:[],edges:[]}};
  project.data.purposeScheme=formal;
  const stale=project.setPurposeScheme(candidate,{actor:'agent'});
  const baseFingerprint=project.data.pendingPurposeScheme.baseSchemeFingerprint;
  project.setPurposeScheme({...formal,operatorGraph:{nodes:[{id:'human-node'}],edges:[]}});
  assert.throws(()=>project.adoptPurposeSchemeProposal(stale.proposalId),error=>{
    assert.equal(error.code,'SCHEME_PROPOSAL_STALE');
    assert.equal(error.details.baseSchemeFingerprint,baseFingerprint);
    return true;
  });
  assert.equal(project.purposeScheme.operatorGraph.nodes[0].id,'human-node');
  assert.equal(project.data.pendingPurposeScheme.proposalId,stale.proposalId);
});

test('pending candidate scheme review is visible outside collapsed details and adoptable without expanding JSON drawer',async()=>{
  const {createRequire}=await import('node:module'),fs=await import('node:fs'),path=await import('node:path');
  const require=createRequire(import.meta.url),{createHarness}=require('./workflow-ui-harness.cjs'),h=await createHarness();
  try{
    const indexHtml=fs.readFileSync(path.resolve(h.root,'index.html'),'utf8');
    assert.match(indexHtml,/id="allowAutoAdoptScheme"/);
    assert.match(indexHtml,/id="agentApprovalBanner"/);
    const makeScheme=(id,nodeDisabled)=>({
      id,
      execution:{unit:'workpiece',dataContracts:'legacy',inputSlots:[{id:'image',required:true}]},
      classificationSpec:{
        schema:'agentcv-classification-spec-1',
        id:'spec-'+id,
        provenance:[{type:'human',status:'confirmed',ref:'qa-proposal'}],
        categories:[
          {id:'GOOD',label:'良品',quality:'good',evidence:[{nodeId:'objects',artifactId:'overlay',label:'几何叠图'}]},
          {id:'UNWELD',label:'未焊',quality:'bad',evidence:[{nodeId:'unweld',artifactId:'unweld_out',label:'未焊输出'}]},
          {id:'UNKNOWN',label:'待定',quality:'undetermined',evidence:[{nodeId:'objects',artifactId:'overlay',label:'几何叠图'}]}
        ],
        metrics:[{id:'ok',type:'boolean'},{id:'unweld',type:'boolean'}],
        rules:[
          {id:'r-unweld',categoryId:'UNWELD',defectLabels:['未焊'],when:{metric:'unweld',equals:true}},
          {id:'r-good',categoryId:'GOOD',when:{all:[{metric:'unweld',equals:false},{metric:'ok',equals:true}]}}
        ],
        coverage:{policy:'fallback',fallbackCategoryId:'UNKNOWN'},
        missing:{NOT_FOUND:'UNKNOWN',MISSING:'UNKNOWN',SKIPPED:'UNKNOWN'},
        conflicts:{mode:'priority',priority:['r-unweld','r-good']},
        aggregation:{mode:'priority',priority:['UNKNOWN','UNWELD','GOOD']},
        fault:{exit:'FAULT'}
      },
      operatorGraph:{
        nodes:[
          {id:'objects',title:'定位',code:'result={"valid":True,"ok":True}',expected_outputs:[{id:'overlay',type:'image',role:'result'}],justification:{tool:{reason:'定位',expectedEvidence:[{kind:'artifact',type:'image',id:'overlay'}]},parameters:[],boundaries:[{condition:'有效',check:{kind:'artifact',type:'image',id:'overlay'},onFailure:'UNKNOWN'}]}},
          {id:'unweld',title:'未焊分析',...(nodeDisabled?{disabled:true}:{}),code:'result={"valid":True,"unweld":False}',expected_outputs:[{id:'unweld_out',type:'image',role:'result'}],justification:{tool:{reason:'未焊分析',expectedEvidence:[{kind:'artifact',type:'image',id:'unweld_out'}]},parameters:[],boundaries:[{condition:'有效',check:{kind:'artifact',type:'image',id:'unweld_out'},onFailure:'UNKNOWN'}]}}
        ],
        edges:[]
      },
      metricBindings:[
        {metric:'ok',nodeId:'objects',path:'ok'},
        {metric:'unweld',nodeId:'unweld',path:'unweld'}
      ]
    });
    h.api.project.data.purposeScheme=makeScheme('formal',true);
    h.api.project.setPurposeScheme(makeScheme('candidate',false),{actor:'agent'});
    h.api.go(6);
    await h.tick();
    const statusButton=h.$('openPurposeScheme');
    assert.equal(statusButton.dataset.pendingProposal,'1');
    assert.match(statusButton.textContent,/待审候选/);
    statusButton.click();
    await h.tick();
    const review=h.w.document.querySelector('.purpose-proposal-review');
    assert.ok(review,'expected visible pending proposal review banner');
    assert.equal(review.closest('details'),null,'proposal adopt/reject controls must not be buried inside collapsed <details>');
    const adoptBtn=[...review.querySelectorAll('button')].find(b=>b.textContent==='采用候选方案');
    assert.ok(adoptBtn);
    adoptBtn.click();
    await h.tick();
    assert.equal(h.api.project.data.pendingPurposeScheme,undefined);
    assert.equal(h.api.project.purposeScheme.operatorGraph.nodes[1].disabled,undefined);
    assert.equal(statusButton.dataset.pendingProposal,'');
    assert.deepEqual(h.errors,[]);
  }finally{h.close();}
});

test('desktop index.html exposes sticky approval banner and persistent auto-adopt toggle end-to-end',async()=>{
  const {createRequire}=await import('node:module'),fs=await import('node:fs'),path=await import('node:path');
  const require=createRequire(import.meta.url);
  const {JSDOM,VirtualConsole}=require('../../qa/node_modules/jsdom');
  const {createCanvas}=require('../../qa/node_modules/@napi-rs/canvas');
  const esbuild=require('esbuild');
  const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
  const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));
  const dom=new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),{url:'http://localhost:1420',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc}),w=dom.window;
  try{
    w.structuredClone=structuredClone;Object.defineProperty(w.crypto,'subtle',{value:require('node:crypto').webcrypto.subtle});
    w.HTMLCanvasElement.prototype.getContext=function(type){return createCanvas(this.width||1,this.height||1).getContext(type)};
    w.ResizeObserver=class{observe(){}disconnect(){}};
    w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
    w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new w.Event('close'))};
    w.__native={invoke:async()=>{throw Error('Native connector not available in DOM test')},isTauri:()=>false,listen:async()=>()=>{}};
    const built=await esbuild.build({stdin:{contents:"import './src/app.js';",resolveDir:root},bundle:true,write:false,format:'iife',platform:'browser',loader:{'.css':'empty'},target:'es2022',logLevel:'silent',define:{'import.meta.env':JSON.stringify({VITE_INSPECTION_QA:'0'}),'import.meta.url':JSON.stringify('file://'+path.join(root,'src/app.js'))},plugins:[{name:'native-dom-test',setup(build){build.onResolve({filter:/^@tauri-apps\/api\//},args=>({path:args.path,namespace:'native-dom-test'}));build.onLoad({filter:/.*/,namespace:'native-dom-test'},()=>({contents:'export const getIdentifier=async()=>"studio.agentcv.dom-test";export class Channel{constructor(o){this.onmessage=o}}export const invoke=(...a)=>window.__native.invoke(...a);export const isTauri=()=>window.__native.isTauri();export const listen=(...a)=>window.__native.listen(...a);export const getCurrentWindow=()=>({onCloseRequested:async()=>()=>{},destroy:async()=>{}});'}))}}]});
    w.eval(built.outputFiles[0].text);
    const tick=()=>new Promise(r=>setTimeout(r,10));
    await tick();
    const api=w.AgentCVDesktop,$=id=>w.document.getElementById(id);
    assert.equal(api.autoAdoptScheme(),false);
    const toggle=$('allowAutoAdoptScheme');
    assert.ok(toggle);
    toggle.checked=true;toggle.dispatchEvent(new w.Event('change',{bubbles:true}));
    await tick();
    assert.equal(api.autoAdoptScheme(),true);
    assert.equal(w.localStorage.getItem('agentcv.allowAutoAdoptScheme'),'1');
    toggle.checked=false;toggle.dispatchEvent(new w.Event('change',{bubbles:true}));
    await tick();
    assert.equal(api.autoAdoptScheme(),false);
    // Simulate a live adopt_purpose_scheme approval request in the sticky chat banner
    const commands=[];
    api.agent.connected=true;api.agent.turn='t-1';api.agent.turnEpoch=api.project.epoch;api.agent.busy=true;api.agent.expectedStamp=api.agent.stamp();
    api.agent.wire=async c=>commands.push(c);
    let executed=0;api.agent.execute=async()=>{executed++;return {ok:true};};
    const req=api.agent.event({type:'tool_request',turn:'t-1',id:'adopt-1',name:'adopt_purpose_scheme',args:{proposal_id:'p1'},autoApprove:true});
    await tick();
    const banner=$('agentApprovalBanner');
    assert.equal(banner.hidden,false);
    assert.equal(banner.dataset.mode,'permission');
    const enableAndAllow=[...banner.querySelectorAll('button')].find(b=>b.textContent==='允许并开启自动采用');
    assert.ok(enableAndAllow);
    enableAndAllow.click();
    await req;
    assert.equal(executed,1);
    assert.equal(api.autoAdoptScheme(),true);
    assert.equal(banner.hidden,true);
    // Also verify sticky pending-proposal banner triggers outside turn and adopts candidate scheme
    const makeScheme=(id,nodeDisabled)=>({
      id,
      execution:{unit:'workpiece',dataContracts:'legacy',inputSlots:[{id:'image',required:true}]},
      classificationSpec:{
        schema:'agentcv-classification-spec-1',id:'spec-'+id,provenance:[{type:'human',status:'confirmed',ref:'qa-banner'}],
        categories:[
          {id:'GOOD',label:'良品',quality:'good',evidence:[{nodeId:'objects',artifactId:'overlay',label:'几何叠图'}]},
          {id:'UNKNOWN',label:'待定',quality:'undetermined',evidence:[{nodeId:'objects',artifactId:'overlay',label:'几何叠图'}]}
        ],
        metrics:[{id:'ok',type:'boolean'}],rules:[{id:'r-good',categoryId:'GOOD',when:{metric:'ok',equals:true}}],
        coverage:{policy:'fallback',fallbackCategoryId:'UNKNOWN'},missing:{NOT_FOUND:'UNKNOWN',MISSING:'UNKNOWN',SKIPPED:'UNKNOWN'},
        conflicts:{mode:'priority',priority:['r-good']},aggregation:{mode:'priority',priority:['UNKNOWN','GOOD']},fault:{exit:'FAULT'}
      },
      operatorGraph:{
        nodes:[
          {id:'objects',title:'定位',...(nodeDisabled?{disabled:true}:{}),code:'result={"valid":True,"ok":True}',expected_outputs:[{id:'overlay',type:'image',role:'result'}],justification:{tool:{reason:'定位',expectedEvidence:[{kind:'artifact',type:'image',id:'overlay'}]},parameters:[],boundaries:[{condition:'有效',check:{kind:'artifact',type:'image',id:'overlay'},onFailure:'UNKNOWN'}]}}
        ],
        edges:[]
      },
      metricBindings:[{metric:'ok',nodeId:'objects',path:'ok'}]
    });
    api.project.data.purposeScheme=makeScheme('formal',true);
    api.project.setPurposeScheme(makeScheme('candidate',false),{actor:'agent'});
    await tick();
    assert.equal(banner.hidden,false);
    assert.equal(banner.dataset.mode,'proposal');
    const adoptNow=[...banner.querySelectorAll('button')].find(b=>b.textContent==='立即采用候选方案');
    assert.ok(adoptNow);
    adoptNow.click();
    await tick();
    assert.equal(api.project.data.pendingPurposeScheme,undefined);
    assert.equal(banner.hidden,true);
    assert.deepEqual(errors,[]);
  }finally{w.close();}
});
