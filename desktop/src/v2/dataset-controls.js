import {sampleCategories, sampleLabel} from './dataset-actions.js';

function el(tag,text) {
  const x=document.createElement(tag);
  if(text!=null)x.textContent=text;
  return x;
}
function button(text, action) {
  const b=el('button',text); b.type='button'; b.onclick=action; return b;
}
export function mountDatasetControls(store,stage) {
  const data=store.dataset, dialog=el('dialog'), bar=el('aside');
  dialog.className='v2-dataset-dialog';
  dialog.setAttribute('aria-label','图像源导入预览');
  document.body.append(dialog);
  bar.className='v2-dataset-labelbar';
  stage.canvasWrap.append(bar);
  for(const type of ['pointerdown','pointermove','pointerup','wheel','dblclick']) bar.addEventListener(type,e=>e.stopPropagation());
  const handle = fn => {
    try { fn(); if(data.mode)stage.root.focus(); } catch(e) { store.emitChange('toast',{level:'error',text:e.message}); }
  };
  data.preview = plan => new Promise(resolve=>{
    const choices=sampleCategories(store.project), rows=[], list=el('div');
    const heading=el('h3','导入 '+plan.directory.split('/').pop());
    const check=el('input'); check.type='checkbox';
    const label=el('label'); label.append(check,' 按目录名分类');
    const suggestions=el('datalist'); suggestions.id='v2-label-choices';
    for(const c of choices) {const o=el('option');o.value=c.name;suggestions.append(o);}
    for(const [group,count] of plan.groups) {
      const row=el('label'), field=el('input'), state=el('small');
      field.value=group.normalize('NFC'); field.disabled=true; field.placeholder='留空只导图';field.setAttribute('list',suggestions.id);field.maxLength=160;
      const refresh=()=>{state.textContent=!check.checked||!field.value.trim()?'只导图':choices.some(c=>c.name.normalize('NFC')===field.value.trim().normalize('NFC')||c.id===field.value.trim())?'已有类别':'新建类别';};
      field.oninput=refresh;refresh();row.append(el('span',group+' · '+count+' 张'),field,state);list.append(row);
      rows.push({group,field,refresh});
    }
    check.onchange=()=>{for(const r of rows){r.field.disabled=!check.checked;r.refresh();}};
    const finish=value=>{dialog.close();resolve(value);};
    dialog.oncancel=e=>{e.preventDefault();finish(null);};
    list.className='v2-import-mapping';
    dialog.replaceChildren(heading,el('p',plan.files.length+' 张待导入 · 同路径跳过 '+plan.duplicates+' 张'),label,list,suggestions,
      button('确认导入',()=>finish(new Map(check.checked ? rows.map(r=>[r.group,r.field.value.trim()]):[]))),button('取消',()=>finish(null)));
    const rootName=plan.directory.split('/').filter(Boolean).at(-1);
    if(rows.some(r=>r.group!==rootName)) {
      const useRoot=button('统一用「'+rootName+'」分类',()=>{
        check.checked=true;
        for(const r of rows){r.field.disabled=false;r.field.value=rootName;r.refresh();}
      });
      dialog.insertBefore(useRoot,list);
    }
    dialog.showModal();check.focus();
  });
  data.pickBrowser = (folder,paths) => new Promise((resolve,reject)=>{
    if(paths.length){reject(Error('指定本机路径请使用桌面版'));return;}
    const input=el('input');input.type='file';input.multiple=true;input.accept='image/*';
    if(folder)input.setAttribute('webkitdirectory','');
    input.oncancel=()=>resolve(null);
    input.onchange=()=>{
      const files=[...input.files].map(file=>{
        const parts=(file.webkitRelativePath||file.name).split('/');
        return {file,path:file.webkitRelativePath||file.name,relative:parts.slice(1).join('/')||file.name,group:folder?(parts.length>2?parts[1]:parts[0]):''};
      }); resolve({files,directory:folder?files[0]?.path.split('/')[0]:null});
    };input.click();
  });
  function draw() {
    bar.hidden=!data.mode;
    if (!data.mode) {bar.replaceChildren();return;}
    const image=store.activeImage(), choices=sampleCategories(store.project);
    const heading = data.mode.review ? '逐张复核' : '连续分类';
    bar.replaceChildren(el('strong',heading+' · 剩余 '+data.mode.remaining.size+' 张'),
      el('span',image?.name+' · '+(sampleLabel(image,choices) || '待标注')));
    const options=el('div');
    for(const [i,c] of choices.entries()) options.append(button((i<9?(i+1)+' ':'')+c.name,()=>handle(()=>data.setAnswer(store.activeImage(),c.name))));
    const field=el('input');field.placeholder='输入新类别，回车标记';field.maxLength=160;field.setAttribute('aria-label','新类别');
    field.onkeydown=e=>{if(e.isComposing)return;if(e.key==='Enter'){e.preventDefault();e.stopPropagation();handle(()=>data.setAnswer(store.activeImage(),field.value));}};
    bar.append(options,field,button('跳过 · S',()=>handle(()=>data.advance())),button('撤销 · Z',()=>handle(()=>data.undo())),button('结束 · Esc',()=>data.close()));
  }
  store.addEventListener('dataset-label-mode',()=>{draw();if(store.projection==='stage')stage.root.focus();});
  store.addEventListener('dataset-label-changed',draw);
  store.addEventListener('image-selected',draw);
  store.addEventListener('projection-changed',()=>{if(store.projection!=='stage')data.close();});
  // Capture keys only on the active canvas; typing in the terminal stays isolated.
  window.addEventListener('keydown',e=>{
    if (!data.mode || e.isComposing || store.activity.pickerOpen || document.querySelector('dialog[open]') ||
      !stage.root.contains(e.target)) return;
    if (e.target.tagName==='INPUT' && e.key!=='Escape') {if(e.key!=='Enter')e.stopPropagation();return;}
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key=e.key.toLowerCase();
    if (!['escape','s','z'].includes(key) && !/^[1-9]$/.test(key)) return;
    e.preventDefault();e.stopPropagation();if(e.repeat)return;
    handle(()=>{
      if(key==='escape')data.close();
      else if(key==='s')data.advance();
      else if(key==='z')data.undo();
      else {const c=sampleCategories(store.project)[Number(key)-1];if(c)data.setAnswer(store.activeImage(),c.name);}
    });
  },true);
  draw();return {dialog};
}
