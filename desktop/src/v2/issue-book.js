import {invoke, isTauri} from '@tauri-apps/api/core';
import {schemeFingerprint} from '../purpose-compiler.js';

const schema = 'agentcv-issue-groups-1';
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const clean = (text, max) => String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const empty = () => ({schema, revision: 0, draft: [], groups: []});
const projectIO = {
  read: project => invoke('read_issue_book', {project}),
  save: payload => invoke('save_issue_book', payload),
  preview: (project, id) => invoke('read_issue_preview', {project, id}),
};

export class IssueBook {
  constructor(store, io = isTauri() ? projectIO : null) {
    this.store = store;
    this.io = io;
    this.path = null;
    this.data = empty();
    this.written = 0;
    this.previews = new Map();
    this.writing = null;
  }

  async load(path) {
    this.path = path;
    const data = path && this.io && await this.io.read(path);
    if (data) {
      if (data.schema !== schema || !Number.isSafeInteger(data.revision) || !Array.isArray(data.draft) || !Array.isArray(data.groups)) throw Error('问题组文件格式无效');
      this.data = data;
      this.written = data.revision;
    }
  }

  changed() {
    this.data.revision++;
    if (!this.path) this.store.project.dirty = true;
    this.store.emitChange('issue-book-changed');
    this.flush().catch(error => this.store.emitChange('toast', {level: 'error', text: '问题组保存失败：' + (error?.message || error)}));
  }

  async flush() {
    if (!this.io || !this.path) return;
    if (!this.writing && this.written < this.data.revision) {
      this.writing = this._write().finally(() => { this.writing = null; });
    }
    await this.writing;
    if (this.written < this.data.revision) await this.flush();
  }

  async _write() {
    while (this.written < this.data.revision) {
      const book = structuredClone(this.data);
      const previews = Object.fromEntries(this.previews);
      await this.io.save({project: this.path, previous: this.written, book, previews});
      this.written = book.revision;
      for (const key of Object.keys(previews)) this.previews.delete(key);
    }
  }

  async preview(entry) {
    if (!entry?.hasPreview) return null;
    if (this.previews.has(entry.id)) return 'data:image/jpeg;base64,' + this.previews.get(entry.id);
    return this.io?.preview(this.path, entry.id);
  }

  capture(image, nodeId, preview, {historical = false, numbers} = {}) {
    const store = this.store;
    const step = nodeId && store.getStepViewForImage(image.id, nodeId);
    const execution = store._savedImageExecution(image.id);
    const unit = execution?.units?.findLast(u => u.imageIds?.includes(image.id) || u.imageId === image.id);
    const run = step?.run;
    const runId = run?.runId || step?.nodeState?.runId || null;
    const archive = !historical && unit && (!runId || unit.runIds?.includes(runId)) ? unit : null;
    const entry = {
      id: id(), imageId: image.id, imageName: image.name, imageRevision: image.contentSha256 || image.assetRef?.sha256 || image.sha256 || null,
      nodeId: nodeId || null, at: now(), source: historical ? 'historical' : 'user',
      schemeAtMark: historical ? null : schemeFingerprint(store.project.purposeScheme),
      runId: historical ? null : runId, runScheme: historical ? null : run?.schemeFingerprint || (archive && execution.schemeFingerprint) || null,
      executionId: archive ? execution.id : null, recordRef: structuredClone(archive?.recordRef || null),
      artifactId: historical || !nodeId ? null : store.activeStepArtifactId || step?.preferredArtifact?.id || null,
      compareOriginal: !historical && Boolean(nodeId && store.stepCompareOriginal),
      summary: historical ? '' : clean(step?.summary || store.getImageVerdict(image.id)?.categoryTitle, 600),
      marks: historical ? [] : structuredClone(store.getHumanMarks(image.id).filter(m => !numbers?.length || numbers.includes(m.number))
        .map(({id, uri, number, revision, geometry, label}) => ({id, uri, number, revision, geometry, label}))),
      hasPreview: Boolean(preview), review: null, finding: null,
    };
    if (preview) this.previews.set(entry.id, preview.split(',')[1]);
    return entry;
  }

  toggle(image, nodeId, getPreview) {
    const old = this.data.draft.find(c => c.imageId === image.id);
    if (old) return this.remove(old.id);
    this.data.draft.push(this.capture(image, nodeId, getPreview?.()));
    this.changed();
  }

  remove(caseId) {
    this.data.draft = this.data.draft.filter(c => c.id !== caseId);
    this.previews.delete(caseId);
    this.changed();
  }

  discard() {
    for (const c of this.data.draft) this.previews.delete(c.id);
    this.data.draft = [];
    this.changed();
  }

  group(groupId) {
    const group = this.data.groups.find(g => g.id === groupId);
    if (!group) throw Error('找不到当前项目中的问题组');
    return group;
  }

  newGroup(question) {
    const text = clean(question, 2000);
    if (!text) throw Error('请写下这组图片要查的问题');
    return {id: id(), question: text, title: clean(text, 70), createdAt: now(), cases: [], tasks: []};
  }

  captureQuestion(text, image, nodeId, options = {}) {
    const group = this.newGroup(text);
    group.cases.push(this.capture(image, nodeId, options.preview, options));
    this.data.groups.unshift(group);
    this.changed();
    return group;
  }

  quotedQuestion(line, context) {
    if (!context || !line || line.startsWith('/') || this !== this.store.issues) return null;
    if (context.token) {
      if (!line.includes(context.token) || !line.replace(context.token, '').trim()) return null;
    } else if (context.image.id !== this.store.activeImage()?.id || context.entry.nodeId !== this.store.activeStepNodeId ||
        !context.entry.marks.some(mark => this.store.getHumanMarks(context.image.id).some(current => current.id === mark.id && current.revision === mark.revision))) return null;
    if (context.preview) {
      context.entry.hasPreview = true;
      this.previews.set(context.entry.id, context.preview.split(',')[1]);
    }
    const group = this.newGroup(context.token ? line.replace(context.token, '').trim() : line);
    group.cases.push(context.entry);
    this.data.groups.unshift(group);
    this.changed();
    return group.id;
  }

  submit(groupId, question) {
    if (!this.data.draft.length) throw Error('请先用 M 选图');
    const group = groupId ? this.group(groupId) : this.newGroup(question);
    if (!groupId) this.data.groups.unshift(group);
    const task = {id: id(), at: now(), cases: this.data.draft.map(c => c.id), history: group.cases.map(c => c.id), delivery: 'pending'};
    group.cases.push(...this.data.draft);
    group.tasks.push(task);
    this.data.draft = [];
    this.changed();
    return {group, task};
  }

  prompt(group, task) {
    return [
      '分析 AgentCV 问题组 ' + group.id + '，任务 ' + task.id + '。',
      '先用 read_issue_group(group_id,task_id) 分页读取任务单。新增 ' + task.cases.length + ' 张，历史 ' +
        task.history.length + ' 个观察。历史样本的人工复核状态、标注与运行版本分别核对。',
      '先概括人指出的现象并用 report_issue_case 更新组标题。标记表示疑似同类；实际根因和 NG 均需核查。' +
      '先查代表例和反例，按需读取单例的标注、旧快照、原图 ROI 或保存的运行记录；有人工复核的案例用 after、after-run 查看复核时的证据。' +
      '逐例用 report_issue_case 带上 task_id 保存支持、矛盾或证据不足及依据。汇总已查数量、反例和待确认项。',
      '默认只分析。若样本多且核查可独立进行，可将分批只读核查交给可用子 Agent；由主 Agent 汇总、写入记录，等待用户指示后修改算法。'
    ].join(' ');
  }

  visit(entry) {
    const image = this.store.project.data.images.find(i => i.id === entry.imageId);
    const revision = image?.contentSha256 || image?.assetRef?.sha256 || image?.sha256;
    if (!image || (revision && entry.imageRevision && revision !== entry.imageRevision)) throw Error('原图缺失或版本已改变');
    this.store.selectImage(image.id);
    this.store.setActiveStep(entry.nodeId, entry.artifactId, {autoLoadDiagnostics: false});
    if (entry.nodeId && Boolean(entry.compareOriginal) !== this.store.stepCompareOriginal) this.store.toggleStepCompare(Boolean(entry.compareOriginal));
  }

  review(groupId, caseId, status, getPreview) {
    const entry = this.group(groupId).cases.find(c => c.id === caseId);
    if (!entry || !['fixed','still-wrong','reference'].includes(status)) throw Error('无效的复核结果');
    if (entry.imageId !== this.store.activeImage()?.id || entry.nodeId !== this.store.activeStepNodeId) throw Error('请先回看这个案例再复核');
    if (entry.review?.after) this.previews.delete(entry.review.after.id);
    const after = this.capture(this.store.activeImage(), entry.nodeId, getPreview?.());
    entry.review = {status, at: after.at, scheme: after.schemeAtMark, runId: after.runId, after};
    this.changed();
  }

  async verify(group, signal, progress) {
    const project = this.store.project;
    const scheme = schemeFingerprint(project.purposeScheme);
    const byImage = new Map();
    for (const entry of group.cases) {
      if (!byImage.has(entry.imageId)) byImage.set(entry.imageId, []);
      byImage.get(entry.imageId).push(entry);
    }
    let done = 0;
    for (const [imageId, entries] of byImage) {
      if (signal.aborted || this.store.issues !== this) break;
      if (schemeFingerprint(project.purposeScheme) !== scheme) throw Error('方案已经改变，已停止本组运行');
      const image = project.data.images.find(i => i.id === imageId);
      const revision = image?.contentSha256 || image?.assetRef?.sha256 || image?.sha256;
      if (!image || entries.some(e => e.imageRevision && e.imageRevision !== revision)) throw Error('原图缺失或版本改变：' + entries[0].imageName);
      progress(done, byImage.size, entries[0].imageName);
      const result = await this.store.runInspection('current', {imageId, diagnostics: entries.some(c => c.nodeId), preserveView: true});
      if (!result.ok) throw Error(result.text);
      if (this.store.issues !== this) break;
      if (schemeFingerprint(project.purposeScheme) !== scheme) throw Error('运行期间方案改变，请重新核查');
      for (const entry of entries) {
        const step = this.store.getStepViewForImage(imageId, entry.nodeId);
        entry.latestCheck = {at: now(), scheme, runId: step?.run?.runId || null,
          summary: clean(step?.summary || this.store.getImageVerdict(imageId)?.categoryTitle, 600)};
      }
      this.changed();
      done++;
    }
    return {done, total: byImage.size};
  }

  read(args) {
    const group = this.group(args.group_id);
    const task = args.task_id ? group.tasks.find(t => t.id === args.task_id) : null;
    if (args.task_id && !task) throw Error('任务编号不属于此问题组');
    const newCases = new Set(task?.cases);
    const caseMap = new Map(group.cases.map(c => [c.id, c]));
    const scoped = task ? [...task.cases, ...task.history].map(key => caseMap.get(key)).filter(Boolean) : group.cases;
    const offset = Math.max(0, Math.trunc(args.offset || 0));
    const limit = Math.max(1, Math.min(12, Math.trunc(args.limit || 6)));
    const entries = scoped.slice(offset, offset + limit).map(c => ({
      case_id: c.id, image: c.imageName, node: c.nodeId, role: task ? newCases.has(c.id) ? 'new' : 'historical' : 'case',
      runId: c.runId, designation: c.role === 'control' ? 'correct-reference' : 'reported-example', review: c.review?.status || 'unreviewed', assessment: (task ? task.findings?.[c.id] : c.finding)?.assessment || null, marks: c.marks.length,
    }));
    return {group_id: group.id, title: group.title, question: group.question, total: scoped.length, offset,
      next_offset: offset + entries.length < scoped.length ? offset + entries.length : null, cases: entries};
  }

  report(args) {
    const group = this.group(args.group_id);
    const task = args.task_id ? group.tasks.find(t => t.id === args.task_id) : null;
    if (args.task_id && (!task || (args.case_id && !task.cases.includes(args.case_id) && !task.history.includes(args.case_id)))) throw Error('任务与案例不匹配');
    const title = clean(args.title, 100);
    if (args.case_id) {
      const entry = group.cases.find(c => c.id === args.case_id);
      const evidence = clean(args.evidence, 1200);
      if (!entry || !evidence || !['supports','contradicts','insufficient'].includes(args.assessment)) throw Error('逐图结论需要案例编号、判断和具体依据');
      entry.finding = {assessment: args.assessment, evidence, at: now(), taskId: task?.id || null};
      if (task) (task.findings ??= {})[entry.id] = entry.finding;
    } else if (!title) throw Error('需要案例结论或问题标题');
    if (title) group.title = title;
    this.changed();
    return {saved: true};
  }
}

const string = {type: 'string'};
const tool = (name, description, properties, required, readOnlyHint) => ({
  name, description, inputSchema: {type: 'object', properties, required},
  annotations: {readOnlyHint, idempotentHint: readOnlyHint, destructiveHint: false, openWorldHint: false},
});
export const issueTools = [
  tool('read_issue_group', '问题组任务单。只返回一页案例索引，含新增/历史角色及人工复核状态。', {
    group_id: string, task_id: string, offset: {type: 'integer', minimum: 0}, limit: {type: 'integer', minimum: 1, maximum: 12},
  }, ['group_id'], true),
  tool('read_issue_case', '按需读取一个案例。metadata 为记录时的节点、运行引用和人工标注；before / after 为标记时 / 复核时画布缩图；roi 为同版原图概览及指定编号的标注裁片；run / after-run 为对应运行摘要。', {
    group_id: string, case_id: string, view: {type: 'string', enum: ['metadata','before','after','roi','run','after-run']}, mark_number: {type: 'integer', minimum: 1},
  }, ['group_id','case_id'], true),
  tool('report_issue_case', '保存问题组的现象标题或单个案例分析。保留人工复核独立；不能代用户确认修好。', {
    group_id: string, task_id: string, case_id: string, title: string, assessment: {type: 'string', enum: ['supports','contradicts','insufficient']}, evidence: string,
  }, ['group_id'], false),
  tool('record_visual_issue', '将用户指出且可明确定位到原图的历史问题登记为可追加组。按用户原问题概括现象。仅记录用户提供或确认的关联；未知的历史运行、标注和版本留空。', {
    image_id: string, node_id: string, question: string, title: string,
  }, ['image_id','question','title'], false),
];

const textResult = value => ({content: [{type: 'text', text: JSON.stringify(value)}]});

function compact(value, depth = 0) {
  if (typeof value === 'string') return value.startsWith('data:') ? '[像素已省略]' : value.slice(0, 240);
  if (!value || typeof value !== 'object') return value;
  if (depth === 3) return Array.isArray(value) ? {count: value.length} : {keys: Object.keys(value).slice(0, 12)};
  if (Array.isArray(value)) return {count: value.length, first: value.slice(0, 4).map(v => compact(v, depth + 1))};
  return Object.fromEntries(Object.entries(value).filter(([key]) => !['base64','dataURL','dataUrl','code'].includes(key))
    .slice(0, 24).map(([key, v]) => [key, compact(v, depth + 1)]));
}

export async function issueToolCall(store, name, args) {
  const book = store.issues;
  if (name === 'read_issue_group') return textResult(book.read(args));
  if (name === 'report_issue_case') {
    const result = book.report(args);
    await book.flush();
    return textResult(result);
  }
  if (name === 'record_visual_issue') {
    const matches = store.project.data.images.filter(i => i.name === args.image_id);
    const image = store.project.data.images.find(i => i.id === args.image_id) || (matches.length === 1 && matches[0]);
    if (!image || !clean(args.question, 2000) || !clean(args.title, 100)) throw Error('需要原图 ID、原问题和现象标题');
    if (args.node_id && !store.project.purposeScheme?.operatorGraph?.nodes.some(n => n.id === args.node_id)) throw Error('节点不存在');
    const old = book.data.groups.find(g => g.question === clean(args.question, 2000) && g.cases[0]?.imageId === image.id);
    const group = old || book.captureQuestion(args.question, image, args.node_id || null, {historical: true});
    book.report({group_id: group.id, title: args.title});
    await book.flush();
    return textResult({group_id: group.id});
  }
  const original = book.group(args.group_id).cases.find(c => c.id === args.case_id);
  if (!original) throw Error('案例不属于此问题组');
  const after = ['after', 'after-run'].includes(args.view);
  const entry = after ? original.review?.after : original;
  if (!entry) throw Error('此例尚无人工复核记录');
  switch (args.view || 'metadata') {
    case 'metadata': {
      const review = entry.review ? {status: entry.review.status, at: entry.review.at, scheme: entry.review.scheme, runId: entry.review.runId,
        afterPreview: Boolean(entry.review.after?.hasPreview)} : null;
      return textResult({...entry, review, marks: entry.marks.map(({number, revision, label, geometry}) =>
        ({number, revision, label, geometry: compact(geometry)}))});
    }
    case 'before':
    case 'after': {
      const preview = await book.preview(entry);
      if (!preview) throw Error('这个时间点没有保存画布快照');
      return {content: [{type: 'image', mimeType: 'image/jpeg', data: preview.split(',')[1]}]};
    }
    case 'roi': {
      const image = store.project.data.images.find(i => i.id === entry.imageId);
      const rev = image?.contentSha256 || image?.assetRef?.sha256 || image?.sha256;
      if (!image || (entry.imageRevision && rev !== entry.imageRevision)) throw Error('原图已缺失或版本不符');
      const marks = args.mark_number ? entry.marks.filter(m => m.number === args.mark_number) : [];
      if (args.mark_number && !marks.length) throw Error('案例未记录此标注编号');
      return store.materializeVisualRef({image_id: entry.imageId}, marks);
    }
    case 'after-run':
    case 'run': {
      let unitSummary;
      let run = entry.runId && store._imageRuns(entry.imageId).flat().find(r => r.runId === entry.runId);
      if (!run && entry.recordRef && book.io) {
        const saved = await invoke('read_inspection_unit', {reference: entry.recordRef});
        if (saved.executionId !== entry.executionId || !(saved.record?.imageIds || [saved.record?.imageId]).includes(entry.imageId)) throw Error('运行归档与案例不匹配');
        unitSummary = {nodeStates: compact(saved.record?.nodeStates), verdict: compact(saved.record?.result)};
        run = saved.runs?.find(r => entry.runId ? r.runId === entry.runId : r.schemeNodeId === entry.nodeId);
      }
      return textResult({available: Boolean(run || unitSummary), unit: unitSummary, runId: run?.runId || entry.runId, atMark: entry.summary,
        result: compact(run?.result), artifacts: run?.artifacts?.slice(0, 32).map(a => ({id: a.id, type: a.type}))});
    }
    default: throw Error('未知的案例视图');
  }
}
