import {aliasSuggestions} from './mark-aliases.js';
import {dimensionFields, geometryFromDimensions} from './mark-geometry.js';
import {isValidGeometry} from './co-annotation-router.js';

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

const shapeName = {rect:'矩形', circle:'圆', arrow:'箭头', point:'点', line:'直线', measure:'测量线', polygon:'多边形', polyline:'折线'};

export function openMarkEditor(parent, {geometry, mark, aliasOnly, history, onConfirm, onClose}) {
  const dialog = element('dialog');
  dialog.className = 'v2-mark-editor';
  const title = element('h3', aliasOnly ? '修改 #' + mark.number + ' 的别名' :
    mark ? '编辑 #' + mark.number + ' · ' + shapeName[geometry.kind] : '为' + shapeName[geometry.kind] + '添加别名');
  dialog.setAttribute('aria-label', title.textContent);
  const label = element('label', '别名');
  const alias = element('input');
  alias.type = 'text';
  alias.autocomplete = 'off';
  alias.maxLength = 100;
  alias.placeholder = '直接输入，或留空保留编号';
  alias.value = mark?.label || '';
  label.append(alias);
  const options = element('div');
  options.className = 'v2-alias-options';
  const hint = element('small');
  let names = [], filled = false;
  const fill = value => {
    alias.value = value;
    filled = true;
    render();
    alias.focus();
    alias.setSelectionRange(value.length, value.length);
  };
  function render() {
    names = filled ? [] : aliasSuggestions(history, geometry.kind, alias.value);
    options.replaceChildren();
    names.forEach((name, i) => {
      const btn = element('button');
      btn.type = 'button';
      btn.append(element('kbd', String(i + 1)), document.createTextNode(name));
      btn.onclick = () => fill(name);
      options.append(btn);
    });
    hint.textContent = names.length ? '数字选词，回车确认 · Shift + 数字输入数字' : '';
    hint.hidden = !names.length;
  }
  alias.oninput = () => { filled = false; render(); };
  dialog.append(title,label,options,hint);
  const fields = mark && !aliasOnly ? dimensionFields(geometry) : [];
  const inputs = [];
  if (fields.length) {
    const grid = element('div');
    grid.className = 'v2-mark-dimensions';
    for (const [name, value] of fields) {
      const row = element('label', name);
      const input = element('input');
      input.type = 'number';
      input.step = 'any';
      input.value = String(Number(value.toFixed(4)));
      input.defaultValue = input.value;
      inputs.push(input);
      row.append(input);
      grid.append(row);
    }
    dialog.append(element('small','尺寸单位为原图像素'),grid);
  }
  const error = element('small');
  error.setAttribute('role','alert');
  const actions = element('footer');
  const cancel = element('button','取消'), save = element('button','确认');
  cancel.onclick = () => dialog.close();
  const confirm = () => {
    const changed = inputs.some(input => input.value !== input.defaultValue);
    const values = inputs.map((input,i) => input.value === input.defaultValue ? fields[i][1] : input.valueAsNumber);
    const next = changed ? geometryFromDimensions(geometry,values) : geometry;
    if (!values.every(Number.isFinite) || !isValidGeometry(next)) {
      error.textContent = '请检查坐标与尺寸，长度、宽高和半径须大于零。';
      return;
    }
    onConfirm(next, alias.value.trim());
    dialog.close();
  };
  save.onclick = confirm;
  actions.append(cancel,save);
  dialog.append(error,actions);
  let composing = false, compositionEnded = -Infinity;
  alias.oncompositionstart = () => { composing = true; };
  alias.oncompositionend = () => { composing = false; compositionEnded = performance.now(); };
  dialog.oncancel = e => {
    if (composing || performance.now() - compositionEnded < 35) e.preventDefault();
  };
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (e.isComposing || composing || e.keyCode === 229 ||
        (e.key === 'Enter' && performance.now() - compositionEnded < 35)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target === alias && e.shiftKey && /^Digit[0-9]$/.test(e.code) && names.length) {
      e.preventDefault();
      alias.setRangeText(e.code.slice(-1),alias.selectionStart,alias.selectionEnd,'end');
      alias.oninput();
    } else if (e.target === alias && !e.shiftKey && /^[1-9]$/.test(e.key) && names[Number(e.key)-1]) {
      e.preventDefault();
      fill(names[Number(e.key)-1]);
    } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      if (!e.repeat) confirm();
    }
  };
  dialog.onclose = () => { dialog.remove(); onClose(); };
  parent.append(dialog);
  render();
  dialog.showModal();
  alias.focus();
  if (mark) alias.select();
  return dialog;
}
