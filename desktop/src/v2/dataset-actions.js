import {invoke, isTauri} from '@tauri-apps/api/core';
import {decode} from '../image.js';
import {buildImageExpectedClassification} from '../workpiece-expected-label.js';

const norm = value => String(value ?? '').trim().normalize('NFC');
const basename = path => path?.split('/').filter(Boolean).at(-1) || '';
export function sampleCategories(project) {
  const choices = (project.purposeScheme?.classificationSpec?.categories || []).map(c => ({id:c.id, name:c.label || c.title || c.id}));
  for (const c of project.data.sampleCategories || []) {
    if (!choices.some(item => item.id === c.id || norm(item.name) === norm(c.name))) choices.push(c);
  }
  return choices;
}

export function sampleLabel(image, choices = []) {
  if (!image) return '';
  const answer = image.expected;
  if (answer?.datasetLabel) return answer.datasetLabel;
  if (answer?.categoryIds?.length) {
    return answer.categoryIds.map(id => choices.find(c => c.id === id)?.name || id).join('、');
  }
  const fields = image.sourceMeaning?.actor === 'human' ? image.sourceMeaning.fields : null;
  return fields?.category || fields?.defectLabels?.join('、') || answer?.status || fields?.quality || '';
}

export function importPaths(raw) {
  const paths = [];
  let part = '', quote = '', escaped = false;
  for (const c of raw.trim()) {
    if (escaped) { part += c; escaped = false; }
    else if (c === '\\' && quote !== "'") escaped = true;
    else if (quote) { if (c === quote) quote = ''; else part += c; }
    else if (c === '"' || c === "'") quote = c;
    else if (/\s/u.test(c)) { if (part) paths.push(part); part = ''; }
    else part += c;
  }
  if (escaped || quote) throw Error('请补全路径的引号或转义字符');
  if (part) paths.push(part);
  return paths;
}

export function prepareImport(project, scan) {
  const known = new Set(project.data.images.map(i => i.source_path || i.sourcePath).filter(Boolean));
  const files = [], groups = new Map();
  for (const file of scan.files) {
    if (known.has(file.path)) continue;
    known.add(file.path); files.push(file);
    groups.set(file.group, (groups.get(file.group) || 0)+1);
  }
  return {...scan, files, groups, duplicates:scan.files.length-files.length};
}

function assignAnswer(project, image, choice) {
  const defined = project.purposeScheme?.classificationSpec?.categories?.some(c => c.id === choice.id);
  const at = new Date().toISOString();
  image.expected = defined ? buildImageExpectedClassification(project,image.id,{categoryId:choice.id}) :
    {categoryIds:[choice.id], at, source:'human', imageSha256:image.contentSha256 || image.sha256,
      provenance:{type:'human',status:'confirmed',ref:'sample:'+image.id+':'+at}};
  image.expected.datasetLabel = choice.name;
}

function resolveChoice(project, name) {
  const text = norm(name);
  if (!text || text.length > 160) throw Error('类别名称须为 1 至 160 个字符');
  const found = sampleCategories(project).find(c => c.id === text || norm(c.name) === text);
  if (found) return found;
  const choice = {id:'human-'+crypto.randomUUID(), name:text};
  (project.data.sampleCategories ??= []).push(choice);
  return choice;
}

export class DatasetActions {
  constructor(store) {
    this.store = store;
    this.mode = null;
    this.importing = false;
    this.labelUndo = [];
  }
  async import(raw, droppedFiles) {
    if (this.importing || this.store.busy) throw Error('请等待当前导入或检测完成');
    this.importing = true;
    const project = this.store.project;
    try {
      const folder = raw.trim() === 'folder';
      const paths = folder ? [] : importPaths(raw);
      const scan = droppedFiles ? {files:Array.from(droppedFiles)
        .filter(f=>/\.(png|jpe?g|bmp|webp|tiff?)$/i.test(f.name))
        .map(file=>({file,path:file.path||file.name,relative:file.name,group:''}))} : isTauri() ? await invoke('preview_image_import',{folder,paths}) : await this.pickBrowser?.(folder,paths);
      if (this.store.project !== project) throw Error('项目已切换');
      if (!scan?.files?.length) return {ok:false,text:scan?.directory ? '目录中没有支持的图片' : '未选择图片'};
      const plan = prepareImport(project,scan);
      if (!plan.files.length) return {ok:true,text:'所选图片已在项目中，同路径跳过 '+plan.duplicates+' 张'};
      const mapping = plan.directory ? await this.preview(plan) : new Map();
      if (!mapping) return {ok:false,text:'已取消导入'};
      const files = !droppedFiles && isTauri() ? (await invoke('index_selected_images',{paths:plan.files.map(f=>f.path)})).images :
        await Promise.all(plan.files.map(async f=>({name:f.file.name,sourcePath:f.path,dataUrl:await fileData(f.file)})));
      if (this.store.project !== project || this.store.busy) throw Error('项目或运行状态已改变，请重新导入');
      const result = await this.commit(project,plan,files,mapping);
      return {ok:true,added:result,text:`已导入 ${result} 张，同路径跳过 ${plan.duplicates} 张`};
    } finally { this.importing = false; }
  }
  async commit(project,plan,files,mapping) {
    for (const name of mapping.values()) if (norm(name).length > 160) throw Error('类别名称最多 160 个字符');
    const board = project.ensureProjectCanvas();
    const existing = board.projectSpaces.sources.find(s => plan.directory && project.data.sampleDirectories?.[s.id] === plan.directory);
    const sourceId = existing?.id || crypto.randomUUID();
    const before = project.data.images.length;
    await project.addImages(files.map((f,i)=>({...f,sourceId,sourceRelativePath:plan.files[i].relative})),decode);
    if(project!==this.store.project)throw Error('项目已切换，未向新项目导入图像');
    const added = project.data.images.slice(before);
    const ids = added.map(image=>image.id);
    if (existing) project.bindCanvasImages(board.id,sourceId,[...existing.imageIds,...ids]);
    else {
      project.addCanvasSource(board.id,{id:sourceId,title:(basename(plan.directory) || (files.length===1 ? files[0].name : files[0].name+' 等 '+files.length+' 张')).slice(0,220),imageIds:ids});
      if (plan.directory) (project.data.sampleDirectories ??= {})[sourceId]=plan.directory;
    }
    const choices = new Map();
    added.forEach((image,i)=>{
      const name=mapping.get(plan.files[i].group);
      if (!name) return;
      if (!choices.has(name)) choices.set(name,resolveChoice(project,name));
      assignAnswer(project,image,choices.get(name));
    });
    project.dirty=true;
    if (project === this.store.project) {
      this.close();
      this.store.emitChange('project-loaded',{title:this.store.projectTitle,imageCount:project.data.images.length});
      await this.store.persistDatasetEdits();
    }
    return added.length;
  }
  label(name) {
    if (this.store.busy || this.importing) throw Error('请等待当前检测或导入完成');
    const image=this.store.activeImage();
    if (!image) throw Error('请先导入图片');
    if (name.trim()) {
      this.close();
      this.setAnswer(image,name);
      return {ok:true,text:'已标记 '+image.name+' · '+image.expected.datasetLabel};
    }
    this.store.setProjection('stage');
    const images = this.store.project.data.images;
    const pending = images.filter(item => !sampleLabel(item));
    const review = pending.length === 0;
    const remaining = new Set((review ? images : pending).map(item => item.id));
    remaining.add(image.id);
    this.mode = {review, remaining};
    this.store.emitChange('dataset-label-mode');
    return {ok:true,text:review ? '图集已有分类，从当前图开始逐张复核 · Esc 结束' : '连续分类 · Esc 结束'};
  }
  setAnswer(image,name) {
    if (this.store.busy) throw Error('检测中不能更改人工答案');
    const project=this.store.project;
    const choice=resolveChoice(project,name);
    const previous=structuredClone(image.expected);
    assignAnswer(project,image,choice);
    this.labelUndo.push({id:image.id,previous,ref:image.expected.provenance.ref});
    this.changed();
    if (this.mode) this.advance();
  }
  changed() {
    this.store.project.dirty=true;
    this.store.emitChange('dataset-label-changed');
    this.store.persistDatasetEdits().catch(error=>this.store.emitChange('toast',{level:'error',text:'分类保存失败：'+(error.message||error)}));
  }
  advance() {
    if (!this.mode) return;
    const {remaining, review} = this.mode;
    const images = this.store.project.data.images;
    const current = this.store.activeImage();
    remaining.delete(current.id);
    if (remaining.size) {
      const index = images.indexOf(current);
      for (let offset = 1; offset < images.length; offset++) {
        const next = images[(index + offset) % images.length];
        if (remaining.has(next.id)) {
          this.store.selectImage(next.id);
          return;
        }
      }
    }
    this.close();
    this.store.emitChange('toast',{level:'info',text:review ? '本轮复核已结束' : '本轮分类已结束'});
  }
  undo() {
    const edit=this.labelUndo.pop();
    const image=edit && this.store.findImage(edit.id);
    if (!image || image.expected?.provenance?.ref!==edit.ref) return;
    image.expected=edit.previous;
    this.mode?.remaining.add(image.id);
    this.store.selectImage(image.id);
    this.changed();
  }
  close() {
    if (!this.mode) return;
    this.mode=null;
    this.store.emitChange('dataset-label-mode');
  }
}

function fileData(file) {
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(r.result); r.onerror=()=>reject(r.error); r.readAsDataURL(file);
  });
}
