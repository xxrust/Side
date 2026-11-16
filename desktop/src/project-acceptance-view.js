import {visibleChoices} from './visible-choices.js';
import {acceptanceCriteria,acceptanceContext,currentAgreement,assessBaselineExecution,compareBaselineExecutions} from './project-acceptance.js';
import {previewHistoricalUnit} from './focused-workspace.js';
import './project-acceptance.css';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
export async function discussAcceptance(view,{caseId}={}){
 const boardId=view.boardId,reference={kind:'project_acceptance',boardId,...(caseId?{caseId}:{})},snapshot=view.project.captureInquirySnapshot(boardId,{itemIds:[],allowUnavailable:true});
 const text=caseId?`請分析並修復失敗案例 ${caseId}。先 get_project_acceptance(case_id) 讀取固定執行、圖片、答案與方案來源；有 recordRef 時 get_inspection_unit 讀取當時實算，按需查看原圖與結果圖。不要用目前結果冒充歷史。修改後 run_acceptance_baseline 跑同一開發基準，再 compare_acceptance_runs 檢查新退步。若案例尚未綁定固定基準，先請我建立；不得篡改人工答案或宣稱已驗收。`:'請用 get_project_acceptance 核對目前驗收約定及缺項，結合 get_purpose_scheme 整理工件單位、分類、缺測、故障、漏檢／誤剔與完整週期預算。逐項向我詢問缺少的依據，用 propose_project_acceptance 保存完整草案；人工確認由面板完成，不代簽、不編造公差或答案。';
 const mainReference={kind:'visual_inquiry',boardId,snapshot,revision:snapshot.revision};return view.onAsk?.({text,question:text,reference:mainReference,visual:{snapshot,images:[]}});
}
export function renderProjectAcceptance(view,state={}){
 const epoch=view.project.epoch,p=view.project,data=p.data.acceptanceWorkspace,context=acceptanceContext(p),root=el('section',undefined,'project-acceptance');state.tab??='agreement';state.page??=0;
 const draw=()=>{const next=renderProjectAcceptance(view,state);if(root.isConnected)root.replaceWith(next);else if(view.projectCards.projectPanel?.dataset.kind==='classification')view.projectCards.projectPanelBody.replaceChildren(next);},button=(title,fn)=>{const b=el('button',title);b.type='button';b.onclick=()=>action(fn);return b;},error=el('p',undefined,'pa-error');error.setAttribute('role','status');
 const action=async fn=>{try{await fn();if(p.epoch===epoch)draw();}catch(e){error.textContent=e.message;}};
 const tabs=el('nav',undefined,'pa-tabs');for(const [id,title]of [['agreement','驗收約定'],['dataset','基準圖片'],['regression','回歸對比']]){const b=button(title,()=>{state.tab=id;state.page=0;});b.setAttribute('aria-current',state.tab===id?'page':'false');tabs.append(b);}root.append(tabs,error);
 const body=el('div',undefined,'pa-body');root.append(body);
 const field=(label,input)=>{const n=el('label');n.append(el('span',label),input);return n;},select=(label,items,value,fn)=>{const n=visibleChoices();n.setAttribute('aria-label',label);for(const [id,title]of items){const o=el('option',title);o.value=id;n.append(o);}n.value=value||'';n.onchange=()=>action(()=>fn(n.value));return n;};
 const pager=(n,size=6)=>{const pages=Math.max(1,Math.ceil(n/size));state.page=Math.max(0,Math.min(state.page,pages-1));const bar=el('nav',undefined,'pa-pager'),prev=button('‹',()=>state.page--),next=button('›',()=>state.page++);prev.disabled=state.page===0;next.disabled=state.page>=pages-1;bar.append(prev,el('span',`${state.page+1} / ${pages} · ${n} 筆`),next);return bar;};
 if(state.tab==='agreement'){
  const agreement=currentAgreement(p);body.append(el('strong',agreement?'人類已確認目前約定':'待人類確認','pa-status'),el('small','與目前分類規則及工件輸入綁定。改算法可比較；改分類／輸入須重新確認。'));
  const form=el('form',undefined,'pa-form'),criteriaGrid=el('div',undefined,'pa-criteria-grid'),policyGrid=el('div',undefined,'pa-policy-grid'),inputs={},draft=context.draft;
  for(const [key,title]of acceptanceCriteria){const input=el('input');input.type='number';input.min=key==='maxCycleMs'?'0.001':'0';input.step='any';if(key!=='maxCycleMs')input.max='100';input.value=draft[key]==null?'':String(draft[key]*(key==='maxCycleMs'?1:100));input.name=key;input.required=true;inputs[key]=input;criteriaGrid.append(field(title+(key==='maxCycleMs'?'':'（%）'),input));}
  for(const [key,title]of [['unitDescription','一件工件／輸入定義'],['missingPolicy','缺測的分類與規則'],['faultPolicy','執行故障的處置'],['source','要求來源／文件或人類說明']]){const input=el('input');input.name=key;input.maxLength=4000;input.value=draft[key]||'';input.required=true;inputs[key]=input;policyGrid.append(field(title,input));}
  form.append(criteriaGrid,policyGrid);
  const save=confirm=>{if(!form.reportValidity())return;const values=Object.fromEntries(Object.entries(inputs).map(([k,n])=>[k,acceptanceCriteria.some(c=>c[0]===k)?Number(n.value)/(k==='maxCycleMs'?1:100):n.value.trim()]));p.proposeAcceptance(values);if(confirm)p.confirmAcceptance();};
  form.onsubmit=e=>{e.preventDefault();action(()=>save(false));};const controls=el('div',undefined,'pa-actions');controls.append(button('保存草案',()=>save(false)),button('我確認這份約定',()=>save(true)),button('請 Agent 整理／詢問缺項',()=>discussAcceptance(view)));form.append(controls);body.append(form);
  const details=el('details',undefined,'canvas-project-classification');details.append(el('summary',`目前分類規則／待確認 ${context.questions.length} 項`));view.projectCards.classificationRoutes(details,{spec:p.purposeScheme?.classificationSpec});for(const c of p.purposeScheme?.classificationSpec?.categories||[])details.append(el('p',`${c.label||c.id} · ${c.quality}`));for(const q of context.questions)details.append(el('p','？ '+q.question));details.append(button('修改分類規格',()=>{const source=(view.projectCards.spaces().sources||[]).find(s=>p.canvasInspectionContext(s.id).applicable);if(!source)throw Error('請先加入待檢圖像源');const cards=view.projectCards.spaces().cards||[],card=cards.find(c=>c.sourceId===source.id&&c.kind==='classification')||p.addCanvasCard(view.boardId,{sourceId:source.id,kind:'classification'});view.projectCards.showClassification(p.canvasInspectionContext(source.id),card);}));body.append(details);
  const repairSection=el('details');repairSection.append(el('summary','修復既有分類卡片的來源關聯'));for(const card of view.projectCards.spaces().cards||[])if(card.kind==='classification'&&!p.canvasInspectionContext(card.sourceId).applicable){const repair=view.projectCards.inspectionCard(card);repair.removeAttribute('style');repairSection.append(repair);}if(repairSection.children.length>1)body.append(repairSection);
 }else if(state.tab==='dataset'){
  body.append(el('p','按批次／實物分組，同組及相同內容不能跨集合。保留集由人類啟動；看過或調過參數的圖片不能當盲測。'));
  state.partition??='development';const controls=el('div',undefined,'pa-actions');controls.append(select('圖片集合',[['development','開發集'],['acceptance','保留驗收集']],state.partition,v=>state.partition=v),button('固定此集合與答案',()=>{p.freezeAcceptanceBaseline({partition:state.partition});state.tab='regression';}));body.append(controls);
  const fixed=new Set(Object.values(p.purposeScheme?.execution?.referenceInputs||{})),all=p.data.images.filter(i=>!fixed.has(i.id)),search=el('input');search.type='search';search.placeholder='搜尋圖片名稱';search.setAttribute('aria-label','搜尋基準圖片');search.value=state.search||'';search.onchange=()=>action(()=>{state.search=search.value;state.page=0;});body.append(search);const rows=all.filter(i=>!state.search||i.name.toLowerCase().includes(state.search.toLowerCase())),pages=pager(rows.length);
  body.append(button('將篩選結果加入此集合',()=>p.assignAcceptanceSamples(rows.map(i=>({imageId:i.id,...(data?.assignments?.[i.id]||{}),partition:state.partition})))));
  const list=el('div',undefined,'pa-samples');for(const image of rows.slice(state.page*6,state.page*6+6)){
   const a=data?.assignments?.[image.id]||{partition:'unassigned',group:'',condition:''},row=el('div',undefined,'pa-sample');row.dataset.imageId=image.id;
   const expected=p.resolveImageExpectedClassification(image.id)?.expected?.categoryIds?.[0];
   const header=el('div',undefined,'pa-sample-header'),thumbWrap=el('div',undefined,'pa-sample-thumb'),thumb=el('img');thumb.alt=image.name;
   if(image.dataURL||image.dataUrl)thumb.src=image.dataURL||image.dataUrl;
   else if(typeof p.readImageThumbnail==='function')p.readImageThumbnail(image.id,{maxDimension:120}).then(url=>{if(url&&thumb.isConnected)thumb.src=url;}).catch(()=>{});
   thumbWrap.append(thumb);
   const meta=el('div',undefined,'pa-sample-meta'),badge=el('span',`${a.partition==='acceptance'?'保留驗收':a.partition==='development'?'開發集':'未分配'} · ${expected?'已標註':'待標註'}`,'pa-sample-badge');
   badge.dataset.partition=a.partition||'unassigned';badge.dataset.labelled=String(!!expected);
   meta.append(el('strong',image.name),el('small',image.width&&image.height?`${image.width} × ${image.height} px`:'原圖資產'),badge);
   header.append(thumbWrap,meta);row.append(header);
   const update=patch=>p.assignAcceptanceSample(image.id,{...a,...patch});
   row.append(select('資料集 '+image.name,[['unassigned','未分配'],['development','開發'],['acceptance','保留驗收']],a.partition,v=>update({partition:v})));
   row.append(select('人工答案 '+image.name,[['','尚無人工答案'],...(p.purposeScheme?.classificationSpec?.categories||[]).map(c=>[c.id,c.label||c.id])],expected,v=>p.setImageExpectedClassification(image.id,v?{categoryId:v,source:'human'}:null)));
   const inputsRow=el('div',undefined,'pa-sample-inputs');
   for(const [key,placeholder]of [['group','同批／同工件分組'],['condition','現場條件，如遮擋／邊界']]){const input=el('input');input.value=a[key];input.placeholder=placeholder;input.setAttribute('aria-label',placeholder+' '+image.name);input.onchange=()=>action(()=>update({[key]:input.value}));inputsRow.append(input);}
   row.append(inputsRow);
   if(context.conditions.length){const conditions=visibleChoices();conditions.multiple=true;conditions.setAttribute('aria-label','這張圖片涵蓋的適用條件 '+image.name);for(const c of context.conditions){const option=el('option',c.name);option.value=c.id;option.selected=(a.conditionIds||[]).includes(c.id);conditions.append(option);}conditions.onchange=()=>action(()=>update({conditionIds:conditions.selectedOptions.map(o=>o.value)}));row.append(el('small','這張圖確實出現哪些情況？只選看得到或有來源的條件。'),conditions);}list.append(row);
  }body.append(list,pages,el('small','固定後保留圖片指紋、人工答案、分類契約與方案版本。缺答案仍可試跑，但不能顯示驗收通過。多相機需要明確工件分組，不會自動合併圖片。'));
 }else{
  const baselines=context.baselines;if(!baselines.length){body.append(el('p','尚未固定基準。到「基準圖片」分配集合、核對人工答案，再固定。'));return root;}
  if(!baselines.some(b=>b.id===state.baselineId))state.baselineId=baselines.at(-1).id;
  body.append(select('固定基準',baselines.map(b=>[b.id,`${b.title} · ${b.samples} 件／${b.labelled} 份答案 · ${b.at.slice(0,16)}`]),state.baselineId,v=>{state.baselineId=v;state.before=null;state.after=null;}));
  const b=baselines.find(b=>b.id===state.baselineId),exec=(p.data.datasetExecutions||[]).filter(e=>e.baselineId===b.id);
  body.append(button(b.partition==='acceptance'?'執行保留驗收（會公開結果）':'重跑固定開發基準',async()=>{if(!view.onRunInspection)throw Error('真實執行器未連接');const options=p.baselineRunOptions(b.id,{actor:'human'});await view.onRunInspection(options);}));
  if(b.partition==='acceptance')body.append(el('small','本集合已保存人工答案。驗收後若據此調參，下一輪獨立驗收應補充未參與開發的圖片。'));
  if(!exec.length){body.append(el('p','尚無此基準的真實執行。'));return root;}
  if(!exec.some(e=>e.id===state.after))state.after=exec.at(-1).id;if(!exec.some(e=>e.id===state.before))state.before=exec.at(-2)?.id||exec[0].id;
  const choices=exec.map(e=>[e.id,`${e.startedAt?.slice(0,19)} · ${e.schemeFingerprint.slice(0,8)} · ${e.status}`]);body.append(field('比較前',select('比較前執行',choices,state.before,v=>state.before=v)),field('比較後',select('比較後執行',choices,state.after,v=>state.after=v)));
  const result=assessBaselineExecution(p,state.after),comparison=compareBaselineExecutions(p,state.before,state.after);const verdict=el('strong',({PASS:'固定樣本檢查通過',FAIL:'固定樣本檢查未通過',INCOMPLETE:'資料／約定不全，尚不能通過'})[result.status],'pa-status');verdict.dataset.status=result.status;body.append(verdict);
  for(const c of result.conditionCoverage||[])body.append(el('p',`${c.name}：${c.samples} 件，${c.labelled} 份答案，${c.matched} 件相符。${c.status==='NO_SAMPLES'?'缺少這類樣本':c.status==='INCOMPLETE'?'還缺答案或實算':'已觀察這批樣本'}${c.required?'；驗收需要涵蓋':''}。`));
  for(const [key,title]of [['missRate','漏檢'],['falseRejectRate','誤剔']]){const interval=result.uncertainty?.[key];if(interval)body.append(el('small',`${title}：${interval.events} / ${interval.total}；依這批樣本估計的 95% 範圍約 ${(interval.lower*100).toFixed(2)}–${(interval.upper*100).toFixed(2)}%。零次失敗仍有不確定性，重跑同批不會增加獨立樣本。`));}

  const checks=el('div',undefined,'pa-checks');for(const c of result.checks){const row=el('div');row.dataset.status=c.status;const format=v=>v==null?'—':c.label.includes('週期')?v.toFixed(v<1?3:1)+' ms':(v*100).toFixed(1)+'%';row.append(el('span',c.label),el('strong',format(c.value)),el('small',`上限 ${format(c.limit)} · 分母 ${c.n}`));checks.append(row);}body.append(checks,el('p',`修復 ${comparison.improved.length} · 分類新退步 ${comparison.regressed.length} · 新增超時 ${comparison.timeRegressed.length} · 未解決／無答案 ${comparison.unresolved.length} · 答案覆蓋 ${result.labelled}/${result.total}`));
  const cycleLimit=result.checks[4].limit,cases=result.rows.filter(r=>!r.matched||r.cycleMs==null||cycleLimit!=null&&r.cycleMs>cycleLimit),pages=pager(cases.length,4);for(const r of cases.slice(state.page*4,state.page*4+4)){const row=el('div',undefined,'pa-case');row.append(el('span',`${p.imageRecord(r.unitId)?.name||r.unitId} · 答案 ${r.expected||'未標註'} → ${r.actual||'未完成'}${r.cycleMs==null?' · 缺週期計時':cycleLimit!=null&&r.cycleMs>cycleLimit?' · 超時 '+r.cycleMs.toFixed(1)+' ms':''}`));if(r.recordRef&&view.onReadInspectionUnit)row.append(button('當時圖像',()=>previewHistoricalUnit(view,r.recordRef)));row.append(button('交給 Agent 分析',()=>{const c=p.createAcceptanceCase(state.after,r.unitId);return discussAcceptance(view,{caseId:c.id});}));body.append(row);}body.append(pages,el('small','只有同一固定基準可比較；圖像與答案不隨調參改變。缺資料、故障或未完成都不算通過。品質小樣本結果不是產線統計保證。'));
 }
 return root;
}
