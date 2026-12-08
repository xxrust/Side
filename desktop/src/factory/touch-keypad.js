/**
 * Evolved Touchscreen Input Sheet for Gloved Industrial Operators & Engineers.
 * Replaces desktop-bound floating windows with a context-aware bottom/center touch sheet:
 * - Shows live measured value, factory default, and bounded safe range [min..max]
 * - One-tap smart preset chips (Factory Default, Current Value, ±step)
 * - Large gloved-touch numeric keypad (or quick LOT code keypad)
 * - Prev / Next parameter stepping without dismissing the sheet
 */

const el = (tag, cls = '', text = '') => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== '' && text != null) n.textContent = String(text);
  return n;
};

const isNum = v => typeof v === 'number' && Number.isFinite(v);

export class TouchKeypadSheet {
  constructor(hostEl) {
    this.hostEl = hostEl;
    this.backdrop = el('div', 'fh-keypad-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.onclick = ev => {
      if (ev.target === this.backdrop) this.close();
    };
    this.sheet = el('div', 'fh-keypad-sheet');
    this.backdrop.append(this.sheet);
    this.hostEl.append(this.backdrop);

    this.opts = null;
    this.buffer = '';
    this.fresh = true;
  }

  open(opts) {
    this.opts = {
      mode: 'number', // 'number' | 'text'
      allowNegative: true,
      allowDecimal: true,
      ...opts,
    };
    this.buffer = this.opts.value != null ? String(this.opts.value) : '';
    this.fresh = true;
    this.backdrop.hidden = false;
    this._render();
  }

  close() {
    this.backdrop.hidden = true;
    this.opts = null;
  }

  _parsedNumber() {
    if (this.opts?.mode !== 'number') return null;
    const v = Number(this.buffer);
    return Number.isFinite(v) ? v : null;
  }

  _validationError() {
    if (!this.opts) return null;
    if (this.opts.mode === 'text') {
      return this.buffer.trim() ? null : '请输入有效编号';
    }
    const v = this._parsedNumber();
    if (v == null) return '请输入有效数字';
    if (isNum(this.opts.min) && v < this.opts.min) return `不能低于安全下限 ${this.opts.min}`;
    if (isNum(this.opts.max) && v > this.opts.max) return `不能超过安全上限 ${this.opts.max}`;
    return null;
  }

  _commit() {
    if (!this.opts) return;
    const err = this._validationError();
    if (err) {
      this._render();
      return;
    }
    const out = this.opts.mode === 'text' ? this.buffer.trim() : this._parsedNumber();
    const cb = this.opts.onCommit;
    this.close();
    cb?.(out);
  }

  _pressDigit(ch) {
    if (this.opts.mode === 'text') {
      this.buffer = this.fresh ? ch : this.buffer + ch;
      this.fresh = false;
      this._render();
      return;
    }
    if (ch === '±') {
      if (!this.opts.allowNegative) return;
      if (this.buffer.startsWith('-')) this.buffer = this.buffer.slice(1);
      else if (this.buffer && this.buffer !== '0') this.buffer = '-' + this.buffer;
      else this.buffer = '-';
      this.fresh = false;
      this._render();
      return;
    }
    if (ch === '.') {
      if (!this.opts.allowDecimal) return;
      if (this.fresh) { this.buffer = '0.'; this.fresh = false; }
      else if (!this.buffer.includes('.')) this.buffer += '.';
      this._render();
      return;
    }
    if (this.fresh) {
      this.buffer = ch;
      this.fresh = false;
    } else {
      this.buffer = this.buffer === '0' ? ch : this.buffer + ch;
    }
    this._render();
  }

  _render() {
    if (!this.opts) return;
    const o = this.opts;
    this.sheet.replaceChildren();

    // Header with Prev / Next stepping
    const head = el('div', 'fh-kp-head');
    const titleBox = el('div', 'fh-kp-title-box');
    titleBox.append(
      el('strong', 'fh-kp-title', o.title || '参数录入'),
      el('span', 'fh-kp-sub', o.subtitle || ''),
    );
    const closeBtn = el('button', 'fh-kp-close', '✕');
    closeBtn.type = 'button';
    closeBtn.onclick = () => this.close();
    head.append(titleBox, closeBtn);
    this.sheet.append(head);

    // Live engineering context strip (measured value, default, range)
    const metaItems = [];
    if (o.liveValue != null) metaItems.push(`当前实测：${o.liveValue}${o.unit ? ` ${o.unit}` : ''}`);
    if (o.defaultValue != null) metaItems.push(`出厂默认：${o.defaultValue}${o.unit ? ` ${o.unit}` : ''}`);
    if (isNum(o.min) || isNum(o.max)) {
      metaItems.push(`允许范围：[${isNum(o.min) ? o.min : '−∞'} .. ${isNum(o.max) ? o.max : '+∞'}]`);
    }
    if (metaItems.length) {
      const ctx = el('div', 'fh-kp-context');
      for (const m of metaItems) ctx.append(el('span', 'fh-kp-ctx-pill', m));
      this.sheet.append(ctx);
    }

    // Large high-contrast readout display
    const err = this._validationError();
    const displayWrap = el('div', `fh-kp-display${err ? ' is-error' : ''}`);
    if (o.mode === 'text') {
      const inp = el('input', 'fh-kp-text-input');
      inp.type = 'text';
      inp.value = this.buffer;
      inp.placeholder = o.placeholder || '输入批次号...';
      inp.oninput = () => {
        this.buffer = inp.value;
        this.fresh = false;
      };
      inp.onkeydown = ev => {
        if (ev.key === 'Enter') this._commit();
      };
      displayWrap.append(inp);
    } else {
      displayWrap.append(
        el('span', 'fh-kp-readout', this.buffer || '0'),
        el('span', 'fh-kp-unit', o.unit || ''),
      );
    }
    this.sheet.append(displayWrap);
    if (err) this.sheet.append(el('div', 'fh-kp-err', err));

    // One-tap smart presets
    if (Array.isArray(o.presets) && o.presets.length) {
      const presets = el('div', 'fh-kp-presets');
      for (const p of o.presets) {
        const b = el('button', 'fh-kp-preset-btn', p.label);
        b.type = 'button';
        b.onclick = () => {
          this.buffer = String(p.value);
          this.fresh = false;
          this._render();
        };
        presets.append(b);
      }
      this.sheet.append(presets);
    }

    // Gloved-touch Keypad Grid
    const keys = o.mode === 'text'
      ? [
        '7', '8', '9', '⌫',
        '4', '5', '6', '-',
        '1', '2', '3', '清空',
        'A', 'B', '0', '确认',
      ]
      : [
        '7', '8', '9', '⌫',
        '4', '5', '6', '清空',
        '1', '2', '3', o.allowNegative ? '±' : '00',
        '0', o.allowDecimal ? '.' : '00', '确认',
      ];

    const grid = el('div', 'fh-kp-grid');
    for (const k of keys) {
      const btn = el('button', [
        'fh-kp-key',
        k === '确认' ? 'is-confirm' : '',
        k === '清空' || k === '⌫' ? 'is-fn' : '',
        o.mode === 'number' && k === '确认' ? 'is-wide' : '',
      ].filter(Boolean).join(' '), k);
      btn.type = 'button';
      btn.dataset.key = k;
      btn.onclick = () => {
        if (k === '确认') this._commit();
        else if (k === '清空') { this.buffer = ''; this.fresh = false; this._render(); }
        else if (k === '⌫') { this.buffer = this.buffer.slice(0, -1); this.fresh = false; this._render(); }
        else this._pressDigit(k);
      };
      grid.append(btn);
    }
    this.sheet.append(grid);

    // Optional Prev / Next parameter stepping footer
    if (o.onPrev || o.onNext) {
      const foot = el('div', 'fh-kp-nav');
      const prevBtn = el('button', 'fh-kp-nav-btn', '‹ 上一项');
      const nextBtn = el('button', 'fh-kp-nav-btn', '下一项 ›');
      prevBtn.type = nextBtn.type = 'button';
      prevBtn.disabled = !o.onPrev;
      nextBtn.disabled = !o.onNext;
      prevBtn.onclick = () => o.onPrev?.();
      nextBtn.onclick = () => o.onNext?.();
      foot.append(prevBtn, nextBtn);
      this.sheet.append(foot);
    }
  }
}
