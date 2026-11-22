import {acceptanceQuestions,currentAgreement} from './project-acceptance.js';
import {buildDiscussionLedger} from './understanding-discussion-ledger.js';
import {iconButton} from './ui-icons.js';
import './project-rail-controls.css';
const el=(tag,cls)=>{const n=document.createElement(tag);if(cls)n.className=cls;return n;};
export function mountProjectRail({view,toolbar,commands}){
 document.body.classList.add('canvas-rail-workspace');
 const rail=document.querySelector('.app-rail>.app-header');const brand=toolbar.querySelector('.brand');if(brand)rail.prepend(brand);rail.append(toolbar);
 const files=commands;files.setAttribute('aria-label','项目文件操作');
 for(const [id,icon,label] of [['newProject','new-project','新项目'],['openProject','folder','打开项目'],['saveProject','save','保存'],['exportProject','export','导出']]){const b=document.getElementById(id);if(b)iconButton(b,icon,label);}
 const about=iconButton(el('button'),'info','关于 SIDE');about.type='button';about.onclick=()=>{const d=el('dialog');const title=el('h2');title.textContent='SIDE';const brand=el('p');brand.textContent='横着走 · Sideways AI';const version=el('p');version.textContent='Desktop · '+(document.querySelector('meta[name="agentcv-version"]')?.content||'版本信息未提供');const close=el('button');close.textContent='关闭';close.onclick=()=>d.close();d.append(title,brand,version,close);document.body.append(d);d.addEventListener('close',()=>d.remove());d.showModal();};files.append(about);
 const dock=el('nav','project-inspection-controls');dock.setAttribute('aria-label','项目检测操作');
 for(const [kind,icon,label,shortLabel] of [['understanding','info','项目本体（共同理解）','本体'],['classification','settings','分类与验收规格','验收'],['statistics','chart','实算统计','统计'],['consultation','help','待咨询','咨询'],['experience','history','工程经验','经验'],['release','export','发布与运行','发布']]){const b=iconButton(el('button'),icon,label);b.type='button';b.dataset.projectPanel=kind;const text=el('span','rail-dock-label');text.textContent=shortLabel;b.append(text);b.onclick=()=>view.perform(()=>{view.projectCards.openProjectPanel(kind);sync();});dock.append(b);}
 const stats=dock.querySelector('[data-project-panel="statistics"]');
 const ns='http://www.w3.org/2000/svg',ring=document.createElementNS(ns,'svg'),stroke=document.createElementNS(ns,'rect');ring.setAttribute('viewBox','0 0 30 28');ring.setAttribute('class','statistics-completion-ring');ring.setAttribute('aria-hidden','true');for(const [key,value] of Object.entries({x:1,y:1,width:28,height:26,rx:6}))stroke.setAttribute(key,value);ring.append(stroke);stats.append(ring);
 let pulseTimer,epoch=view.project.epoch,observed=view.project.data.events?.at(-1)?.id,executionId=null,processed=0;
 const clearPulse=()=>{clearTimeout(pulseTimer);stats.classList.remove('cycle-complete');stats.title='实算统计';};stats.addEventListener('click',clearPulse);
 const stopWatching=view.project.on(()=>{const event=view.project.data.events?.at(-1);if(epoch!==view.project.epoch){epoch=view.project.epoch;observed=event?.id;executionId=null;processed=0;clearPulse();return;}if(!event||event.id===observed)return;observed=event.id;if(event.action!=='dataset_execution_progress')return;if(executionId!==event.executionId){executionId=event.executionId;processed=0;}if(event.processed>processed){processed=event.processed;stats.classList.add('cycle-complete');stats.title='本件周期已完成，查看最新实算统计';clearTimeout(pulseTimer);pulseTimer=setTimeout(clearPulse,4200);}});
 const boardTools=el('div','project-board-controls');boardTools.setAttribute('aria-label','画板操作');toolbar.append(dock,boardTools);
 const sync=()=>{const history=document.querySelector('.solution-version-entry');if(history){if(!history.querySelector('.rail-dock-label')){const text=el('span','rail-dock-label');text.textContent='历史';history.append(text);}if(history.parentElement!==dock)dock.append(history);}const heading=view.panel.querySelector('.inquiry-heading');if(heading){heading.querySelector('h2')?.remove();boardTools.replaceChildren(heading);}
  const exec=document.querySelector('.flow-execution-controls');if(exec&&exec.parentElement!==toolbar)toolbar.insertBefore(exec,dock);
  const state=document.getElementById('openPurposeScheme');if(state&&state.parentElement!==toolbar)toolbar.insertBefore(state,dock);
  const activeKind=view.projectCards.projectPanel?.isConnected?view.projectCards.projectPanel.dataset.kind:null;
  for(const b of dock.querySelectorAll('[data-project-panel]'))b.setAttribute('aria-pressed',String(b.dataset.projectPanel===activeKind));
  const count=view.projectCards.spaces().cards?.filter(c=>c.kind==='consultation').flatMap(c=>view.projectCards.consultations(c)).filter(q=>q.status!=='APPLIED').length||0;
  const ask=dock.querySelector('[data-project-panel="consultation"]');ask.dataset.count=count||'';ask.classList.toggle('needs-answer',count>0);ask.setAttribute('aria-label',count?`待咨询：${count} 项需处理`:'待咨询');
  const ledger=buildDiscussionLedger(view.project),ontologyMissing=ledger.counts.undiscussed+(ledger.hasPending?1:0),ontologyBtn=dock.querySelector('[data-project-panel="understanding"]');
  ontologyBtn.dataset.count=ontologyMissing||'';ontologyBtn.classList.toggle('needs-answer',ontologyMissing>0);ontologyBtn.setAttribute('aria-label',ontologyMissing?`项目本体（共同理解）：${ontologyMissing} 项待讨论或待核对`:'项目本体（共同理解）');
  const acceptance=dock.querySelector('[data-project-panel="classification"]'),missing=view.project.data.acceptanceWorkspace?acceptanceQuestions(view.project).length+(currentAgreement(view.project)?0:1):0;acceptance.dataset.count=missing||'';acceptance.classList.toggle('needs-answer',missing>0);acceptance.title=missing?'分类与验收规格：有待确认事项':'分类与验收规格';
  view.projectCards.refreshProjectPanel();
 };
 view.onChromeRendered=sync;return {sync,destroy(){stopWatching();clearPulse();}};
}
