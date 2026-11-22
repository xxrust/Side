import {algorithmRunCurrent} from './algorithm-workspace.js';

const clone=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const finite=Number.isFinite;
const stable=value=>JSON.stringify(value,(_,item)=>record(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const sessions=new WeakMap();
const limits=Object.freeze({components:32,metrics:24,columns:24,tableRows:200,plotSeries:8,plotPoints:2048,textCharacters:12000});
const kinds=['image','metrics','table','plot','text','data'];
const runRoots=['status','title','error','stdout','stderr','traceback','environment','result'];
const sections=['document','tool','parameters','boundary'];
const uid=()=>crypto.randomUUID();
function fingerprint(value){const encoded=stable(value);let a=2166136261,b=2246822507;for(let i=0;i<encoded.length;i++){a=Math.imul(a^encoded.charCodeAt(i),16777619);b=Math.imul(b^encoded.charCodeAt(i),3266489909);}return `${encoded.length}:`+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');}
function fail(code,path,message,hint){const error=Error(message);error.code=code;error.errors=[{code,path,message,hint:hint??'使用 get_algorithm_run 读取该 run 的真实产物与字段，再修正 presentation_json；视图只引用资料，不填造数值或 HTML。'}];throw error;}
function onlyKeys(value,allowed,path){for(const key of Object.keys(value))if(!allowed.includes(key))fail('PRESENTATION_FIELD_UNSUPPORTED',path?`${path}.${key}`:key,`不支持的视图字段：${path?path+'.':''}${key}`,'此位置仅支持 '+allowed.join(' / ')+'；不要传入未实作的 size、style 或任意版面设置。先读 get_algorithm_capabilities.presentation 的 componentExamples，使用实际支持的结构再提交。');}
function name(value,path,max=200){if(typeof value!=='string'||!value.trim()||value.length>max)fail('PRESENTATION_TEXT_INVALID',path,`${path} 需要 ${max} 字以内的非空文字`);return value;}
function id(value,path){if(typeof value!=='string'||!/^[-\w.]{1,120}$/.test(value))fail('PRESENTATION_ID_INVALID',path,`${path} 需要稳定且不重复的 ID`);return value;}
function pathValue(root,path='',label='source.path',{allowMissing=false}={}){
 if(typeof path!=='string'||path.length>1000)fail('PRESENTATION_PATH_INVALID',label,'资料路径需为 1000 字以内的字符串');
 let value=root;
 for(const key of path.split('.').filter(Boolean)){if(['__proto__','prototype','constructor'].includes(key))fail('PRESENTATION_PATH_MISSING',label,`不允许存取资料字段：${path}`);if(value===null||typeof value!=='object'||!Object.hasOwn(value,key)){if(allowMissing)return undefined;fail('PRESENTATION_PATH_MISSING',label,`没有实际资料字段：${path}`);}value=value[key];}
 return value;
}
function boundScalar(value,path){if(value===null||typeof value==='boolean'||typeof value==='string'||finite(value))return typeof value==='string'?value.slice(0,500):value;fail('PRESENTATION_SCALAR_REQUIRED',path,'数字卡或表格储存格需要实际纯量；对象请继续指定字段路径');}
function getRun(project,runId){const run=project.data.algorithmRuns?.find(run=>run.runId===runId);if(!run)fail('PRESENTATION_RUN_MISSING','run_id','找不到指定的真实算法运算记录');return run;}
function assertArtifactBinding(run,artifact){
 if(artifact.source){const source=clone(artifact.source),boundRunId=source.runId;delete source.runId;if(boundRunId!==undefined&&boundRunId!==run.runId||stable(source)!==stable(run.sourceBinding))fail('PRESENTATION_ARTIFACT_SOURCE_MISMATCH',`artifacts.${artifact.id}.source`,'产物来源与指定运算不一致');}
}
function resolveSource(run,component,path){
 if(!record(component.source)||Object.keys(component.source).some(key=>!['artifactId','path','scope'].includes(key))||component.source.scope!==undefined&&!['run','result'].includes(component.source.scope))fail('PRESENTATION_SOURCE_INVALID',`${path}.source`,'来源仅接受 artifactId、相对资料 path 及 scope:run／result');
 if(component.source.artifactId!==undefined){
  if(component.source.scope==='run')fail('PRESENTATION_SOURCE_INVALID',`${path}.source.scope`,'run scope 不能同时指定 artifactId；产物使用其自身资料路径');
  id(component.source.artifactId,`${path}.source.artifactId`);const artifact=run.artifacts?.find(artifact=>artifact.id===component.source.artifactId);
  if(!artifact)fail('PRESENTATION_ARTIFACT_MISSING',`${path}.source.artifactId`,'指定产物没有在这次运算产生');assertArtifactBinding(run,artifact);
  if(component.kind==='image'){
   if(component.source.path)fail('PRESENTATION_IMAGE_PATH_INVALID',`${path}.source.path`,'图片直接引用产物 ID，不读任意资料网址');
   const dataUrl=artifact.dataUrl||artifact.dataURL;
   if(artifact.type!=='image'||typeof dataUrl!=='string'||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(dataUrl)||!finite(artifact.width)||artifact.width<=0||!finite(artifact.height)||artifact.height<=0)fail('PRESENTATION_IMAGE_INVALID',`${path}.source`,'这不是具有效像素内容及尺寸的实算图片产物');
   return {artifact,data:{dataUrl,width:artifact.width,height:artifact.height,artifactId:artifact.id,artifactSha256:artifact.sha256??null}};
  }
  if(artifact.type!=='json'||!Object.hasOwn(artifact,'data'))fail('PRESENTATION_DATA_UNAVAILABLE',`${path}.source`,'数字与图表必须引用已保存的 JSON 产物，不能把文件路径当数据');
  return {artifact,data:pathValue(artifact.data,component.source.path??'',`${path}.source.path`,{allowMissing:component.kind==='data'})};
 }
 if(component.kind==='image')fail('PRESENTATION_IMAGE_ARTIFACT_REQUIRED',`${path}.source`,'图片必须引用本次运算的 image 产物 ID');
 if(component.source.scope==='run'){
  const root=typeof component.source.path==='string'?component.source.path.split('.').filter(Boolean)[0]:null;
  if(!runRoots.includes(root))fail('PRESENTATION_RUN_PATH_FORBIDDEN',`${path}.source.path`,'run scope 仅能读 status／title／error／stdout／stderr／traceback／environment／result，不能读程序、任意文件或认证资料');
  return {artifact:null,data:pathValue(run,component.source.path,`${path}.source.path`,{allowMissing:component.kind==='data'})};
 }
 return {artifact:null,data:pathValue(run.result,component.source.path??'',`${path}.source.path`,{allowMissing:component.kind==='data'})};
}
function normalizeFields(fields,path,max){
 if(!Array.isArray(fields)||!fields.length||fields.length>max)fail('PRESENTATION_FIELDS_INVALID',path,`需要 1–${max} 个明确字段`);
 return fields.map((field,index)=>{const at=`${path}.${index}`;if(!record(field))fail('PRESENTATION_FIELDS_INVALID',at,'字段需要 label 和 path');onlyKeys(field,['label','path','unit'],at);name(field.label,`${at}.label`,120);if(typeof field.path!=='string'||field.path.length>1000)fail('PRESENTATION_PATH_INVALID',`${at}.path`,'字段需要相对资料路径');if(field.unit!==undefined&&(typeof field.unit!=='string'||field.unit.length>40))fail('PRESENTATION_UNIT_INVALID',`${at}.unit`,'显示单位需为 40 字以内的文字；不能代替标定或数值换算');return {label:field.label,path:field.path,...(field.unit===undefined?{}:{unit:field.unit})};});
}
function resolveComponent(run,input,index){
 const at=`components.${index}`;if(!record(input))fail('PRESENTATION_COMPONENT_INVALID',at,'每个视图元件需要 ID、kind、title 与来源');
 id(input.id,`${at}.id`);name(input.title,`${at}.title`);if(!kinds.includes(input.kind))fail('PRESENTATION_KIND_INVALID',`${at}.kind`,'可用 image／metrics／table／plot／text／data；不能注入 HTML 或脚本');
 onlyKeys(input,['id','kind','title','source',...({metrics:['fields'],table:['columns'],plot:['series','x']}[input.kind]||[])],at);
 const component={id:input.id,kind:input.kind,title:input.title,source:clone(input.source)},resolved=resolveSource(run,component,at),value=resolved.data;
 if(input.kind==='image')return {...component,data:value};
 if(input.kind==='metrics'){
  component.fields=normalizeFields(input.fields,`${at}.fields`,limits.metrics);
  return {...component,data:{fields:component.fields.map(field=>({...field,value:boundScalar(pathValue(value,field.path,`${at}.fields.${field.path}`),`${at}.fields.${field.path}`)}))}};
 }
 if(input.kind==='table'){
  if(!Array.isArray(value))fail('PRESENTATION_ARRAY_REQUIRED',`${at}.source`,'表格来源必须是实际资料数组');component.columns=normalizeFields(input.columns,`${at}.columns`,limits.columns);
  return {...component,data:{columns:component.columns,rows:value.slice(0,limits.tableRows).map((row,rowIndex)=>component.columns.map(column=>boundScalar(pathValue(row,column.path,`${at}.rows.${rowIndex}.${column.path}`),`${at}.rows.${rowIndex}.${column.path}`))),totalRows:value.length,omittedRows:Math.max(0,value.length-limits.tableRows)}};
 }
 if(input.kind==='plot'){
  if(!Array.isArray(value))fail('PRESENTATION_ARRAY_REQUIRED',`${at}.source`,'曲线来源必须是实际资料数组');component.series=normalizeFields(input.series,`${at}.series`,limits.plotSeries);if(input.x!==undefined&&(typeof input.x!=='string'||input.x.length>1000))fail('PRESENTATION_PATH_INVALID',`${at}.x`,'曲线 x 需为相对字段路径，不填则用原数组索引');if(input.x!==undefined)component.x=input.x;
  const count=Math.min(value.length,limits.plotPoints),indices=Array.from({length:count},(_,i)=>count===1?0:Math.round(i*(value.length-1)/(count-1)));
  const series=component.series.map(field=>({...field,points:indices.map(index=>{const x=input.x===undefined?index:pathValue(value[index],input.x,`${at}.x`),y=pathValue(value[index],field.path,`${at}.series.${field.path}`);if(!finite(x)||!finite(y))fail('PRESENTATION_NUMERIC_REQUIRED',`${at}.series.${field.path}`,'曲线坐标必须是实际有限数字；不自动猜数字或删除失败资料点');return {x,y,index};})}));
  return {...component,data:{series,totalPoints:value.length,shownPoints:count,sampled:count<value.length}};
 }
 if(input.kind==='data'){const rendered=value===undefined?'尚未输出结果':JSON.stringify(value,null,2);if(typeof rendered!=='string')fail('PRESENTATION_JSON_DATA_REQUIRED',`${at}.source`,'资料元件需要真实 JSON 输出');return {...component,data:{text:rendered.slice(0,limits.textCharacters),totalCharacters:rendered.length,truncated:rendered.length>limits.textCharacters}};}
 if(typeof value!=='string')fail('PRESENTATION_STRING_REQUIRED',`${at}.source`,'文字符件需要真实字符串输出；数字或对象请用数字卡、表格、曲线或 data');
 return {...component,data:{text:value.slice(0,limits.textCharacters),totalCharacters:value.length,truncated:value.length>limits.textCharacters}};
}
function getStored(project,presentationId){const id=presentationId||project.data.activeAlgorithmPresentationId,presentation=project.data.algorithmPresentations?.find(item=>item.id===id);if(!presentation)fail('PRESENTATION_MISSING','presentation_id','尚未建立或找不到指定的算法视图');return presentation;}
export function presentationDataFingerprint(run,presentation){return fingerprint(presentation.components.map((component,index)=>{const resolved=resolveSource(run,component,`components.${index}`);return {component,artifactId:resolved.artifact?.id??null,artifactSha256:resolved.artifact?.sha256??null,data:resolved.data};}));}
function state(project,presentation,run){const applicable=project.image?.id===presentation.imageId,dataCurrent=presentation.presentationDataFingerprint===presentationDataFingerprint(run,presentation),sourceCurrent=dataCurrent&&stable(presentation.sourceBinding)===stable(run.sourceBinding)&&presentation.codeSha256===(run.codeSha256??null)&&algorithmRunCurrent(project,run);return {applicable,inapplicable:!applicable,dataCurrent,sourceCurrent,current:applicable&&sourceCurrent,status:!applicable?'INAPPLICABLE':sourceCurrent?'CURRENT':'STALE'};}

export function algorithmPresentationCapabilities(){return {schema:'agentcv-algorithm-presentation-contract-1',kinds:[...kinds],layouts:['focus','compare'],limits:{...limits},allowedProperties:{root:['title','imageId','outputId','layout','components'],componentCommon:['id','kind','title','source'],kindSpecific:{image:[],metrics:['fields'],table:['columns'],plot:['series','x'],text:[],data:[]},field:['label','path','unit'],unknownProperties:'原子拒绝；不忽略未支持的 size、style 或版面选项，不能声称它们已生效。'},componentExamples:{image:{id:'overlay',kind:'image',title:'原图与结果',source:{artifactId:'overlay'}},metrics:{id:'size',kind:'metrics',title:'本次宽度',source:{path:'measurement'},fields:[{label:'宽度',path:'width',unit:'px'}]},table:{id:'quality',kind:'table',title:'逐侧品质',source:{artifactId:'stats',path:'rows'},columns:[{label:'侧别',path:'side'},{label:'RMS',path:'rms'}]},plot:{id:'profile',kind:'plot',title:'实算剖面',source:{artifactId:'profile',path:'points'},x:'distance',series:[{label:'强度',path:'intensity'}]},text:{id:'note',kind:'text',title:'实算说明',source:{path:'message'}},data:{id:'execution-error',kind:'data',title:'本次执行错误',source:{scope:'run',path:'error'}}},dataReferences:'source:{artifactId?,path?,scope?:result|run}；有 artifactId 从该 JSON 产物读，否则默认从 run.result 读。scope:run 仅允许 status/title/error/stdout/stderr/traceback/environment/result 根字段。图片只接受实际 image 产物。metrics.fields/table.columns/plot.series 使用相对资料路径；plot.x 不填则为索引。data 可保底展示任何真实 JSON，未输出字段显示「尚未输出结果」，不补造数值。',dataExample:{id:'execution-error',kind:'data',title:'本次执行错误',source:{scope:'run',path:'error'}},scope:'只宣告真实运算资料的显示方式，不执行 HTML／JS，不改算法、人工答案或发布。节点文档连回原运算记录；可展示失败／诊断运算，但不能把展示成功当算法通过。',renderReceipt:'宿主回执记录元件挂载与图片载入，不能证明人眼可见、图像语义正确、量测准确或已完成工程验收。'};}
export function proposeAlgorithmPresentation(project,{run_id,presentation_json}){
 const run=getRun(project,run_id);let input;try{input=typeof presentation_json==='string'?JSON.parse(presentation_json):presentation_json}catch{fail('PRESENTATION_JSON_INVALID','presentation_json','视图宣告不是有效 JSON');}
 if(!record(input))fail('PRESENTATION_JSON_INVALID','presentation_json','视图宣告需要 JSON 对象');name(input.title,'title');
 onlyKeys(input,['title','imageId','outputId','layout','components'],'');
 if(!run.sourceBinding?.images?.some(image=>image.imageId===input.imageId))fail('PRESENTATION_IMAGE_MISMATCH','imageId','视图图片必须是该运算真正使用的输入图片');
 if(!['focus','compare'].includes(input.layout??'focus'))fail('PRESENTATION_LAYOUT_INVALID','layout','版面可用 focus 或 compare');
 if(input.outputId!==undefined)id(input.outputId,'outputId');
 if(!Array.isArray(input.components)||!input.components.length||input.components.length>limits.components)fail('PRESENTATION_COMPONENTS_INVALID','components',`需要 1–${limits.components} 个实际资料元件`);
 const components=input.components.map((component,index)=>resolveComponent(run,component,index));if(new Set(components.map(component=>component.id)).size!==components.length)fail('PRESENTATION_DUPLICATE_ID','components','同一视图的元件 ID 不可重复');
 const presentation={schema:'agentcv-algorithm-presentation-1',id:uid(),revision:1,title:input.title,imageId:input.imageId,outputId:input.outputId??null,layout:input.layout??'focus',runId:run.runId,codeSha256:run.codeSha256??null,sourceBinding:clone(run.sourceBinding),components:components.map(({data,...component})=>component),createdAt:new Date().toISOString(),author:'agent',stage:'TRIAL'};
 presentation.presentationDataFingerprint=presentationDataFingerprint(run,presentation);
 project.checkpoint();project.data.algorithmPresentations||=[];project.data.algorithmPresentations.push(presentation);project.data.activeAlgorithmPresentationId=presentation.id;sessions.delete(project);project.event('algorithm_presentation_proposed',{presentation_id:presentation.id,run_id:run.runId,image_id:presentation.imageId,component_ids:presentation.components.map(component=>component.id)});
 return readAlgorithmPresentation(project,{presentation_id:presentation.id});
}
export function readAlgorithmPresentation(project,{presentation_id,include_data=false}={}){
 const presentation=getStored(project,presentation_id),run=getRun(project,presentation.runId),binding=state(project,presentation,run);let session=sessions.get(project);
 if(session&&(session.imageId!==(project.image?.id??null)||!binding.sourceCurrent)){sessions.delete(project);session=null;}
 const stored=project.data.algorithmPresentationReceipts?.filter(receipt=>receipt.presentationId===presentation.id).at(-1),receipt=stored?{...clone(stored),currentAtRender:stored.current,current:binding.current,sourceCurrent:binding.sourceCurrent,applicable:binding.applicable,latest:!!session&&session.token===stored.renderToken&&session.presentationId===presentation.id&&session.imageId===project.image?.id&&session.revision===presentation.revision,validForCurrentView:!!session&&session.token===stored.renderToken&&binding.current}:null;
 return {...clone(presentation),...binding,runStatus:run.status,evidenceAudit:clone(run.evidenceAudit),justification:clone(run.justification),documentation:run.documentation,components:include_data?presentation.components.map((component,index)=>resolveComponent(run,component,index)):clone(presentation.components),renderReceipt:receipt,scope:'资料显示与工程采用分开；CURRENT 只指来源及目前图片适用，不能代表算法或量测已通过。'};
}
export function beginAlgorithmPresentationRender(project,presentationId,{selectedComponentId,section='tool'}={}){
 const presentation=getStored(project,presentationId);if(!sections.includes(section))fail('PRESENTATION_SECTION_INVALID','section','依据页可用 tool／parameters／boundary');
 const selected=selectedComponentId??presentation.components[0].id;if(!presentation.components.some(component=>component.id===selected))fail('PRESENTATION_COMPONENT_MISSING','selectedComponentId','找不到指定的视图元件');
 const session={token:uid(),presentationId:presentation.id,revision:presentation.revision,runId:presentation.runId,imageId:project.image?.id??null,selectedComponentId:selected,section};sessions.set(project,session);return clone(session);
}
export function recordAlgorithmPresentationRender(project,{presentationId,renderToken,components,viewport}={}){
 const presentation=getStored(project,presentationId),run=getRun(project,presentation.runId),session=sessions.get(project),binding=state(project,presentation,run);
 if(!session||session.token!==renderToken||session.presentationId!==presentationId||session.revision!==presentation.revision||session.imageId!==(project.image?.id??null))fail('PRESENTATION_RENDER_STALE','renderToken','这不是目前画面最后一次渲染；切换图片或依据页后需要重新建立宿主回执');
 if(!Array.isArray(components)||components.length>presentation.components.length)fail('PRESENTATION_RECEIPT_INVALID','components','宿主回执需列出本视图实际挂载的元件');
 const seen=new Set(),observed=components.map((item,index)=>{
  const expected=presentation.components.find(component=>component.id===item.componentId);if(!expected||seen.has(item.componentId)||!['mounted','loaded','error'].includes(item.status))fail('PRESENTATION_RECEIPT_INVALID',`components.${index}`,'回执元件 ID 与状态不属于本视图');seen.add(item.componentId);
  const artifact=expected.source.artifactId?run.artifacts.find(artifact=>artifact.id===expected.source.artifactId):null;
  if(item.artifactId!==undefined&&item.artifactId!==(artifact?.id??null)||item.artifactSha256!==undefined&&item.artifactSha256!==(artifact?.sha256??null))fail('PRESENTATION_RECEIPT_ARTIFACT_MISMATCH',`components.${index}`,'宿主观察的产物 ID 或摘要与指定元件来源不一致');
  if(item.status==='loaded'&&expected.kind!=='image')fail('PRESENTATION_RECEIPT_INVALID',`components.${index}.status`,'只有实际图片有载入状态');
  const dimensions={};for(const key of ['width','height','naturalWidth','naturalHeight'])if(item[key]!==undefined){if(!finite(item[key])||item[key]<0)fail('PRESENTATION_RECEIPT_INVALID',`components.${index}.${key}`,'尺寸必须来自有限非负的实际观察');dimensions[key]=item[key];}
  if(expected.kind==='image'&&item.status==='loaded'&&(!(dimensions.naturalWidth>0)||!(dimensions.naturalHeight>0)))fail('PRESENTATION_RECEIPT_INVALID',`components.${index}`,'图片 loaded 需要真实 naturalWidth／naturalHeight，不能只凭元件已挂载');
  if(expected.kind==='image'&&item.status==='loaded'){if(dimensions.naturalWidth!==artifact?.width||dimensions.naturalHeight!==artifact?.height)fail('PRESENTATION_RECEIPT_IMAGE_MISMATCH',`components.${index}`,'实际载入图片尺寸与指定实算产物不同，不能沿用另一张图的回执');}
  return {componentId:item.componentId,kind:expected.kind,status:item.status,artifactId:artifact?.id??null,artifactSha256:artifact?.sha256??null,path:expected.source.path??'',...dimensions,...(item.status==='error'?{error:String(item.error||'元件显示失败').slice(0,500)}:{})};
 });
 const viewportRecord={};if(viewport!==undefined){if(!record(viewport))fail('PRESENTATION_RECEIPT_INVALID','viewport','viewport 需要实际观察的宽高');for(const key of ['width','height'])if(viewport[key]!==undefined){if(!finite(viewport[key])||viewport[key]<0)fail('PRESENTATION_RECEIPT_INVALID',`viewport.${key}`,'视口尺寸无效');viewportRecord[key]=viewport[key];}}
 const selected=observed.find(component=>component.componentId===session.selectedComponentId),receipt={schema:'agentcv-algorithm-render-receipt-1',id:uid(),presentationId:presentation.id,revision:presentation.revision,renderToken,runId:run.runId,imageId:presentation.imageId,activeImageId:project.image?.id??null,presentationDataFingerprint:presentation.presentationDataFingerprint,current:binding.current,sourceCurrent:binding.sourceCurrent,applicable:binding.applicable,selectedComponentId:session.selectedComponentId,section:session.section,components:observed,viewport:viewportRecord,renderedAt:new Date().toISOString(),status:observed.some(component=>component.status==='error')?'ERROR':!selected?'INCOMPLETE':selected.kind==='image'&&selected.status!=='loaded'?'PENDING_IMAGE':'MOUNTED',claim:'元件挂载／图片载入观察；不证明画面人眼可见、内容正确或工程验收通过。'};
 project.data.algorithmPresentationReceipts||=[];project.data.algorithmPresentationReceipts.push(receipt);if(project.data.algorithmPresentationReceipts.length>100)project.data.algorithmPresentationReceipts.splice(0,project.data.algorithmPresentationReceipts.length-100);
 return {...clone(receipt),latest:true,validForCurrentView:binding.current};
}

/** Validate saved references without executing programs or treating saved receipts as live UI. */
export function prepareAlgorithmPresentations(data){
 const presentations=data.algorithmPresentations??[],receipts=data.algorithmPresentationReceipts??[];
 if(!Array.isArray(presentations)||presentations.length>1000||!Array.isArray(receipts)||receipts.length>100)fail('PRESENTATION_SAVED_INVALID','algorithmPresentations','已保存的算法视图或回执清单格式／数量无效');
 const ids=new Set();
 for(const presentation of presentations){
  if(!record(presentation)||presentation.schema!=='agentcv-algorithm-presentation-1'||!Number.isInteger(presentation.revision)||presentation.revision<1||!Array.isArray(presentation.components)||!presentation.components.length||presentation.components.length>limits.components||typeof presentation.presentationDataFingerprint!=='string')fail('PRESENTATION_SAVED_INVALID','algorithmPresentations','已保存视图缺少有效 schema、修订、资料指纹或元件');
  id(presentation.id,'presentation.id');name(presentation.title,'presentation.title');if(ids.has(presentation.id))fail('PRESENTATION_DUPLICATE_ID','algorithmPresentations','已保存的视图 ID 重复');ids.add(presentation.id);
  const run=data.algorithmRuns?.find(run=>run.runId===presentation.runId);if(!run||!run.sourceBinding?.images?.some(image=>image.imageId===presentation.imageId)||!record(presentation.sourceBinding)||!['focus','compare'].includes(presentation.layout))fail('PRESENTATION_SAVED_SOURCE_INVALID','algorithmPresentations','已保存视图引用不存在的运算、图片或版面');
  if(presentation.outputId!==null&&presentation.outputId!==undefined)id(presentation.outputId,'presentation.outputId');
  const componentIds=new Set();presentation.components.forEach((component,index)=>{resolveComponent(run,component,index);if(componentIds.has(component.id))fail('PRESENTATION_DUPLICATE_ID','components','已保存视图元件 ID 重复');componentIds.add(component.id);});
 }
 if(data.activeAlgorithmPresentationId!==undefined&&data.activeAlgorithmPresentationId!==null&&!ids.has(data.activeAlgorithmPresentationId))fail('PRESENTATION_SAVED_ACTIVE_INVALID','activeAlgorithmPresentationId','目前视图引用不存在的已保存视图');
 const receiptIds=new Set();for(const receipt of receipts){
  const presentation=presentations.find(item=>item.id===receipt?.presentationId);if(!record(receipt)||receipt.schema!=='agentcv-algorithm-render-receipt-1'||!presentation||receipt.runId!==presentation.runId||receipt.imageId!==presentation.imageId||!Number.isInteger(receipt.revision)||!Array.isArray(receipt.components)||receipt.components.length>limits.components||!presentation.components.some(component=>component.id===receipt.selectedComponentId)||!sections.includes(receipt.section)||typeof receipt.renderToken!=='string'||typeof receipt.renderedAt!=='string'||!['ERROR','INCOMPLETE','PENDING_IMAGE','MOUNTED'].includes(receipt.status))fail('PRESENTATION_SAVED_RECEIPT_INVALID','algorithmPresentationReceipts','已保存宿主回执缺少有效来源、元件或状态');
  id(receipt.id,'receipt.id');if(receiptIds.has(receipt.id))fail('PRESENTATION_DUPLICATE_ID','algorithmPresentationReceipts','已保存回执 ID 重复');receiptIds.add(receipt.id);
  const seen=new Set();for(const component of receipt.components){if(!record(component)||!presentation.components.some(item=>item.id===component.componentId&&item.kind===component.kind)||seen.has(component.componentId)||!['mounted','loaded','error'].includes(component.status))fail('PRESENTATION_SAVED_RECEIPT_INVALID','algorithmPresentationReceipts.components','已保存回执元件不属于该视图');seen.add(component.componentId);}
 }
 // Apply defaults only after all validation succeeds. No program, image load or render occurs here.
 data.algorithmPresentations=presentations;data.algorithmPresentationReceipts=receipts;if(data.activeAlgorithmPresentationId===undefined)data.activeAlgorithmPresentationId=null;
}
