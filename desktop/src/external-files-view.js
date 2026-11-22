import {externalEditors} from './external-run-files.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
export function createExternalFilesView({api,onError=()=>{}}){
 let dialog=null;
 return {async open(run,kind='code'){
  const prepared=await api.prepare(run);dialog?.remove();dialog=el('dialog');dialog.className='external-files-dialog';dialog.setAttribute('aria-label','执行证据文件');
  const heading=el('header');heading.append(el('h3',run.title||'执行证据'));const close=el('button','×');close.setAttribute('aria-label','关闭文件入口');close.onclick=()=>dialog.close();heading.append(close);dialog.append(heading,el('p','实算只读快照；请选择应用查看。完整程序与资料不在平台内铺开。'));
  if(run.procedureTrace?.capture?.mode==='essential'){const notice=el('p','日常检测未采集完整过程数据；需要时可让 Agent 对指定图片打开诊断重跑。新诊断不会补写历史观测。');notice.setAttribute('role','status');dialog.append(notice);}
  const files=el('div');for(const file of prepared.files){const row=el('div'),button=el('button',file.name);button.title=file.path;button.setAttribute('aria-label','打开文件 '+file.name);row.append(button,el('small',file.kind==='code'?'程序':file.kind==='logs'?'输出／错误':file.kind==='environment'?'环境记录':'已保存数据'));button.onclick=()=>{row.querySelector('select')?.remove();row.querySelector('[data-open]')?.remove();const select=el('select');select.setAttribute('aria-label',file.name+' 的开启方式');for(const app of externalEditors){const option=el('option',app.label);option.value=app.id;select.append(option)}const open=el('button','开启');open.dataset.open='true';open.onclick=async()=>{open.disabled=true;try{await api.open(file.reference,select.value)}catch(error){onError(error.message);const note=el('p',error.message);note.setAttribute('role','alert');row.append(note)}finally{open.disabled=false}};row.append(select,open);select.focus();};files.append(row);if(file.kind===kind)button.dataset.current='true';}
  dialog.append(files);dialog.addEventListener('close',()=>{dialog.remove();dialog=null},{once:true});document.body.append(dialog);dialog.showModal();
 }};
}
