import './visible-choices.css';
// A directly visible choice list. The small value/options facade lets existing
// forms migrate without native selects or a second, hidden dropdown control.
export function visibleChoices(){
 const root=document.createElement('div'),search=document.createElement('input'),list=document.createElement('div'),count=document.createElement('small');
 root.className='visible-choices';list.className='visible-choice-list';search.type='search';search.placeholder='搜寻选项';search.setAttribute('aria-label','搜寻选项');
 HTMLElement.prototype.append.call(root,search,list,count);
 let options=[],multiple=false;const choose=o=>{if(multiple)o.selected=!o.selected;else for(const item of options)item.selected=item===o;sync();root.dispatchEvent(new Event('change',{bubbles:true}));};
 function sync(){root.setAttribute('role','group');for(const b of list.children){const o=options.find(o=>o.value===b.dataset.value);b.setAttribute('aria-pressed',String(!!o?.selected));}count.textContent=options.length>64?`显示 ${list.children.length} / ${options.length} 项；可搜寻其他项目`:'';}
 function draw(){search.hidden=options.length<9;list.replaceChildren();const query=search.value.trim().toLocaleLowerCase();for(const o of options.filter(o=>!query||o.textContent.toLocaleLowerCase().includes(query)).slice(0,64)){const b=document.createElement('button');b.type='button';b.textContent=o.textContent;b.setAttribute('aria-label',o.textContent);b.dataset.value=o.value;b.disabled=o.disabled;b.onclick=()=>choose(o);list.append(b);}sync();}
 Object.defineProperties(root,{
  value:{get:()=>options.find(o=>o.selected)?.value||'',set:value=>{for(const o of options)o.selected=o.value===value;sync();}},
  options:{get:()=>options},selectedOptions:{get:()=>options.filter(o=>o.selected)},
  multiple:{get:()=>multiple,set:value=>{multiple=!!value;if(!multiple&&options.length&&!options.some(o=>o.selected))options[0].selected=true;draw();}}
 });
 root.append=(...items)=>{for(const item of items){if(item.tagName!=='OPTION')throw Error('可见选项需要 option 资料');if(!multiple&&item.selected)for(const prior of options)prior.selected=false;options.push(item);if(!multiple&&!options.some(o=>o.selected))options[0].selected=true;}draw();};
 root.replaceChildren=(...items)=>{options=[];root.append(...items);};search.oninput=draw;draw();return root;
}
