const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
function button(text, action, title = '') {
  const btn = el('button', text, 'v2-tui-hint');
  btn.type = 'button';
  if (title) btn.title = title;
  btn.onclick = action;
  return btn;
}
const reviewLabels = {fixed: '已确认修好', 'still-wrong': '仍有问题', reference: '正确对照'};
const findings = {supports: '支持假设', contradicts: '反例', insufficient: '证据不足'};

export class IssuePanel {
  constructor(stage, deliver) {
    this.stage = stage;
    this.store = stage.store;
    this.deliver = deliver;
    this.strip = el('aside', null, 'v2-issue-strip');
    this.strip.setAttribute('aria-label', '问题图片');
    this.dialog = el('dialog', null, 'v2-issue-dialog');
    this.dialog.setAttribute('aria-labelledby', 'v2-issue-heading');
    this.dialog.oncancel = event => { event.preventDefault(); this.close(); };
    this.dialog.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); this.close(); }
      if (this.mode === 'discard' && event.key.toLowerCase() === 'y' && !event.repeat) {
        event.preventDefault(); this.discard();
      } else if (this.mode === 'discard' && event.key.toLowerCase() === 'n') this.close();
      event.stopPropagation();
    });
    // Let the user interact with the collection without beginning a canvas annotation.
    for (const type of ['pointerdown','pointerup','pointermove','wheel','dblclick']) {
      this.strip.addEventListener(type, event => event.stopPropagation());
    }
    stage.canvasWrap.append(this.strip);
    stage.root.append(this.dialog);
    this.expanded = false;
    this.review = null;
    this.sending = new Set();
    this.store.addEventListener('issue-book-changed', () => {
      this.render();
      if (this.mode === 'history' && this.dialog.open) {
        const selectedId = this.dialog.querySelector('select')?.value;
        const scroll = this.dialog.scrollTop;
        this.history(selectedId);
        this.dialog.scrollTop = scroll;
      }
    });
    this.store.addEventListener('image-selected', () => this.render());
    this.store.addEventListener('run-completed', () => { if (this.review) this.render(); });
    this.store.addEventListener('step-changed', () => this.render());
    this.store.addEventListener('project-loaded', () => {
      this.verification?.controller.abort();
      this.review = null;
      this.expanded = false;
      this.close();
      this.render();
    });
    this.render();
  }

  get book() { return this.store.issues; }

  snapshot() {
    const {canvas, primaryFrame, primaryFrameImage, loadingStepFrame} = this.stage;
    if (!primaryFrame || primaryFrameImage !== this.store.activeImage() || loadingStepFrame || !canvas.width || !canvas.height) return null;
    const scale = Math.min(1, 540 / Math.max(canvas.width, canvas.height));
    const copy = el('canvas');
    copy.width = Math.max(1, Math.round(canvas.width * scale));
    copy.height = Math.max(1, Math.round(canvas.height * scale));
    try {
      copy.getContext('2d').drawImage(canvas, 0, 0, copy.width, copy.height);
      const src = copy.toDataURL('image/jpeg', 0.76);
      return src.startsWith('data:image/jpeg;base64,') ? src : null;
    } catch { return null; }
  }

  toggle() {
    const image = this.store.activeImage();
    if (image) this.book.toggle(image, this.store.activeStepNodeId, () => this.snapshot());
    this.stage.root.focus({preventScroll: true});
  }

  open(title, mode) {
    this.mode = mode;
    const heading = el('h2', title);
    heading.id = 'v2-issue-heading';
    const head = el('header');
    head.append(heading, button('关闭', () => this.close()));
    this.dialog.replaceChildren(head);
    this.store.activity.pickerOpen = true;
    if (!this.dialog.open) this.dialog.showModal();
  }

  close() {
    if (!this.dialog.open) return;
    this.dialog.close();
    this.mode = null;
    this.store.activity.pickerOpen = false;
    this.stage.root.focus({preventScroll: true});
  }

  warn(error) {
    const text = String(error?.message || error);
    if (this.dialog.open) {
      const message = this.dialog.querySelector('[role=alert]') || el('p');
      message.setAttribute('role', 'alert'); message.textContent = text;
      this.dialog.append(message);
    } else this.store.emitChange('toast', {level: 'error', text});
  }

  confirmDiscard() {
    this.open(`放弃本次选择的 ${this.book.data.draft.length} 张图片？`, 'discard');
    const cancel = button('继续选图 (Esc)', () => this.close());
    const actions = el('footer', null, 'v2-issue-actions');
    actions.append(cancel, button('清空选择 (Y)', () => this.discard()));
    this.dialog.append(actions);
    cancel.focus();
  }

  discard() { this.book.discard(); this.close(); }

  escape() {
    if (this.expanded) { this.expanded = false; this.render(); return true; }
    if (this.review) { this.review = null; this.render(); return true; }
    if (this.book.data.draft.length) { this.confirmDiscard(); return true; }
    return false;
  }

  visit(entry) {
    try { this.book.visit(entry); this.stage.root.focus({preventScroll: true}); }
    catch (error) { this.warn(error); }
  }

  thumbnail(entry, list) {
    const img = el('img');
    img.alt = '';
    const image = this.store.project.data.images.find(i => i.id === entry.imageId);
    if (!image) return img;
    const source = image.dataURL || image.dataUrl;
    if (source) { img.loading = 'lazy'; img.src = source; }
    else if (this.store.project.readImageThumbnail) {
      this.store.project.readImageThumbnail(image.id, {maxDimension: 80}).then(thumb => {
        if (list.isConnected) img.src = thumb.dataURL;
      }).catch(() => {});
    }
    return img;
  }

  render() {
    const entries = this.book?.data.draft || [];
    if (!entries.length) this.expanded = false;
    this.strip.hidden = !entries.length && !this.review;
    this.strip.replaceChildren();
    if (entries.length) {
      const row = el('div', null, 'v2-issue-row');
      const selected = entries.some(c => c.imageId === this.store.activeImage()?.id);
      const toggle = button(`已标记 ${entries.length} 张 · 当前图${selected ? '已选 ✓' : '未选'} ${this.expanded ? '▴' : '▾'}`, () => {
        this.expanded = !this.expanded; this.render(); this.stage.root.focus({preventScroll: true});
      });
      toggle.setAttribute('aria-expanded', String(this.expanded));
      row.append(toggle, button('归组 ↵', () => this.grouping()));
      this.strip.append(row);
      if (this.expanded) {
        const list = el('div', null, 'v2-issue-list');
        this.strip.append(list);
        for (const c of entries) {
          const line = el('div', null, 'v2-issue-row');
          const jump = button(c.imageName, () => this.visit(c), c.nodeId || '原图');
          jump.prepend(this.thumbnail(c, list));
          const role = button(c.role === 'control' ? '正确对照' : '疑似错例', () => {
            c.role = c.role === 'control' ? 'suspect' : 'control';
            this.book.changed();
          }, '切换疑似错例或正确对照');
          line.append(jump, role, button('移除', () => { this.book.remove(c.id); this.stage.root.focus(); }));
          list.append(line);
        }
      }
    }
    if (this.review) this.renderReview();
  }

  grouping() {
    const entries = this.book.data.draft;
    if (!entries.length) { this.history(); return; }
    this.open(`将已标记的 ${entries.length} 张图归入哪个问题？`, 'group');
    const options = el('div', null, 'v2-issue-options');
    const question = el('textarea');
    question.placeholder = '这批图要查什么？';
    question.setAttribute('aria-label', '新问题');
    let selected = null;
    const add = (value, label) => {
      const row = el('label');
      const radio = el('input');
      radio.type = 'radio'; radio.name = 'issue-group';
      radio.checked = value === null;
      radio.onchange = () => { selected = value; question.hidden = value !== null; };
      row.append(radio, document.createTextNode(label)); options.append(row);
    };
    add(null, '作为新问题');
    const nodes = new Set(entries.map(c => c.nodeId).filter(Boolean));
    const relevance = group => Number(group.cases.some(c => nodes.has(c.nodeId)));
    const groups = [...this.book.data.groups].sort((a,b) => relevance(b) - relevance(a) || b.createdAt.localeCompare(a.createdAt));
    for (const g of groups) add(g.id, `${g.title} · 首例 ${g.cases[0]?.imageName || '—'} · ${g.cases.length} 例 · ${reviewLabels[g.cases[0]?.review?.status] || '待复核'}`);
    const submit = button('交给 Agent 分析', () => {
      try {
        const {group, task} = this.book.submit(selected, question.value);
        this.history(group.id);
        this.send(group, task);
      } catch (error) { this.warn(error); }
    });
    submit.classList.add('v2-issue-primary');
    const actions = el('footer', null, 'v2-issue-actions');
    actions.append(submit, button('管理历史问题', () => this.history()));
    this.dialog.append(options, question, actions);
    options.querySelector('input').focus();
  }

  async send(group, task) {
    if (this.sending.has(task.id)) return;
    this.sending.add(task.id);
    const book = this.book;
    try {
      await book.flush();
      if (this.book !== book) return;
      await this.deliver(book.prompt(group, task));
      task.delivery = 'sent';
      book.changed();
      await book.flush();
      if (this.book !== book) return;
      if (this.mode === 'history' && this.dialog.querySelector('select')?.value === group.id) this.close();
      this.store.emitChange('toast', {level:'info', text:`已发送「${group.title}」任务单 · ${task.cases.length} 张`});
    } catch (error) { if (this.book === book) this.warn(error); }
    finally { this.sending.delete(task.id); }
  }

  history(selectedId) {
    this.open('问题组与复核', 'history');
    const groups = this.book.data.groups;
    const recover = button('从当前 Agent 对话补录历史问题', async () => {
      try {
        await this.deliver('请从当前项目的这段对话中，找出用户实际指出过且能对应到唯一原图的问题。每个不同问题调用 record_visual_issue，传入原问题、准确图名或 ID、确知的节点和一句现象标题。找不到明确图像关联的请列出待确认，不推测历史运行版本或修复结果。');
        this.close();
      } catch (error) { this.warn(error); }
    });
    this.dialog.append(recover);
    if (!groups.length) { this.dialog.append(el('p', '还没有问题组。在画布上按 M 选图，按回车归组。')); return; }
    const select = el('select');
    select.setAttribute('aria-label', '选择问题组');
    for (const group of groups) {
      const option = el('option', group.title); option.value = group.id; select.append(option);
    }
    select.value = selectedId || groups[0].id;
    select.onchange = () => this.history(select.value);
    const group = this.book.group(select.value);
    this.dialog.append(select, el('p', group.question));
    const lastTask = group.tasks.at(-1);
    if (lastTask?.delivery === 'sent') {
      const total = lastTask.cases.length + lastTask.history.length;
      this.dialog.append(el('span', `本次任务已记录分析 ${Object.keys(lastTask.findings || {}).length}/${total} 例`));
    }
    for (const task of group.tasks.filter(t => t.delivery === 'pending')) {
      this.dialog.append(button(`发送待提交任务 · ${task.cases.length} 张`, () => this.send(group, task)));
    }
    const list = el('div', null, 'v2-issue-options');
    const newest = new Set(group.tasks.at(-1)?.cases || []);
    const ordered = [...group.cases.filter(c => newest.has(c.id)), ...group.cases.filter(c => !newest.has(c.id))];
    for (const c of ordered) {
      const label = [c.imageName, c.nodeId || '原图', c.role === 'control' ? '正确对照' : newest.has(c.id) ? '新增' : '历史',
        reviewLabels[c.review?.status] || '待复核', findings[c.finding?.assessment]].filter(Boolean).join(' · ');
      list.append(button(label, () => {
        this.close(); this.startReview(group, ordered, c);
      }));
    }
    this.dialog.append(list);
    const controls = el('div', null, 'v2-issue-actions');
    const verify = button('运行本组图片', () => this.runGroup(group));
    verify.disabled = Boolean(this.verification || this.store.busy);
    controls.append(verify);
    if (this.verification?.group === group) {
      controls.append(el('span', this.verification.label), button('本张完成后停止', () => this.verification?.controller.abort()));
    }
    this.dialog.append(controls);
    const unresolved = group.cases.filter(c => c.review?.status === 'still-wrong');
    if (unresolved.length && !group.tasks.some(t => t.delivery === 'pending')) {
      this.dialog.append(button(`将仍有问题的 ${unresolved.length} 例交给 Agent`, () => {
        const task = {id: crypto.randomUUID(), at: new Date().toISOString(), cases: unresolved.map(c => c.id), history: group.cases.filter(c => !unresolved.includes(c)).map(c => c.id), delivery: 'pending'};
        group.tasks.push(task); this.book.changed(); this.history(group.id); this.send(group, task);
      }));
    }
  }

  async runGroup(group) {
    if (this.verification || this.store.busy) return;
    const book = this.book;
    const job = {group, controller: new AbortController(), label: ''};
    this.verification = job;
    const refresh = () => {
      if (this.dialog.open && this.mode === 'history' && this.dialog.querySelector('select')?.value === group.id) this.history(group.id);
    };
    try {
      const result = await book.verify(group, job.controller.signal, (done, total, name) => {
        job.label = `已运行 ${done}/${total} · ${name}`; refresh();
      });
      if (book === this.book) this.store.emitChange('toast', {level:'info', text:`本组已运行 ${result.done}/${result.total} 张，结果待人工复核`});
    } catch (error) {
      this.verification = null;
      refresh();
      if (book === this.book) this.warn(error);
      return;
    } finally {
      this.verification = null;
    }
    if (book === this.book) refresh();
  }

  startReview(group, ordered, entry) {
    this.review = {group, ordered, entry};
    this.visit(entry); this.render();
  }

  renderReview() {
    const {group, ordered, entry} = this.review;
    const index = ordered.indexOf(entry);
    const pane = el('div', null, 'v2-issue-review');
    pane.append(el('strong', `${group.title} · ${index + 1}/${ordered.length}`),
      el('span', `${entry.imageName} · ${entry.nodeId || '原图'} · ${reviewLabels[entry.review?.status] || '待复核'}`));
    if (entry.hasPreview) {
      const old = el('img'); old.alt = '标记时的画布快照';
      pane.append(el('span', '标记时'), old);
      this.book.preview(entry).then(src => { if (src && old.isConnected) old.src = src; }).catch(() => { old.alt = '标记时快照未能读取'; });
    } else pane.append(el('span', '此例没有标记时的快照'));
    if (entry.summary) pane.append(el('span', '标记时 · ' + entry.summary));
    if (entry.latestCheck) pane.append(el('span', '本组最近一次运行 · ' + (entry.latestCheck.summary || '暂无量测摘要')));
    const currentStep = this.store.getStepViewForImage(entry.imageId, entry.nodeId);
    if (entry.nodeId) {
      const current = currentStep?.run;
      const state = !current ? '当前没有可用运行记录' : current.runId === entry.runId ? '当前仍显示标记时的运行' : '当前运行 · ' + (currentStep.summary || current.runId);
      pane.append(el('span', state));
    }
    if (entry.finding) pane.append(el('span', findings[entry.finding.assessment] + ' · ' + entry.finding.evidence));
    const nav = el('div', null, 'v2-issue-row');
    const move = delta => this.startReview(group, ordered, ordered[(index + delta + ordered.length) % ordered.length]);
    nav.append(button('上一例', () => move(-1)), button('下一例', () => move(1)), button('结束复核', () => {
      this.review = null; this.render(); this.stage.root.focus();
    }));
    const actions = el('div', null, 'v2-issue-row');
    if (entry.imageId === this.store.activeImage()?.id && entry.nodeId === this.store.activeStepNodeId) {
      for (const [status, label] of Object.entries(reviewLabels)) actions.append(button(label, () => {
        try { this.book.review(group.id, entry.id, status, () => this.snapshot()); } catch (error) { this.warn(error); }
      }));
    } else actions.append(button('回到本例', () => this.visit(entry)));
    pane.append(nav, actions); this.strip.append(pane);
  }
}
