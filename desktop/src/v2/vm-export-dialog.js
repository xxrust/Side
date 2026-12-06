import {invoke, isTauri} from '@tauri-apps/api/core';
import {vmExportPlan} from './vm-export-plan.js';

function element(tag, text) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  return item;
}

export function vmExportMenu(event, open) {
  document.querySelector('.v2-vm-menu')?.remove();
  const menu = element('div');
  menu.className = 'v2-vm-menu';
  menu.popover = 'auto';
  menu.addEventListener('keydown', event => event.stopPropagation());
  const button = element('button', '导出为 VM 4.3 自定义算子…');
  menu.append(button);
  document.body.append(menu);
  menu.addEventListener('toggle', e => { if (e.newState === 'closed') menu.remove(); });
  button.onclick = () => { menu.hidePopover(); open(); };
  menu.showPopover();
  menu.style.left = Math.max(0, Math.min(event.clientX, window.innerWidth - menu.offsetWidth)) + 'px';
  menu.style.top = Math.max(0, Math.min(event.clientY, window.innerHeight - menu.offsetHeight)) + 'px';
  button.focus();
}

export function showVmExport(scheme, nodeId) {
  const dialog = element('dialog');
  dialog.className = 'v2-dataset-dialog v2-vm-export';
  dialog.setAttribute('aria-label', '导出 VM 4.3 自定义算子');
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  const close = element('button', '关闭');
  close.onclick = () => dialog.close();
  dialog.append(element('h3', '导出 VM 4.3 自定义算子'));
  const feedback = element('p');
  feedback.setAttribute('role', 'status');
  try {
    const plan = vmExportPlan(scheme, nodeId);
    dialog.append(element('p', 'VM 输入 · 原图（Mono8 / RGB24）'),
      element('p', plan.nodes.map(node => node.title).join(' → ')),
      element('p', '输出端口 · ResultValid 始终包含'));
    const checks = plan.ports.map(port => {
      const label = element('label'), check = element('input');
      check.type = 'checkbox';
      check.checked = true;
      label.append(check, document.createTextNode(' ' + port.metric + ' → ' + port.port + ' (' + port.vmType + ')'));
      dialog.append(label);
      return check;
    });
    if (plan.unavailable.length) dialog.append(element('p', '未映射到 VM 端口 · ' + plan.unavailable.join('、')));
    dialog.append(element('p', '导出源码包后，可在 Windows 连接 VM 4.3 官方模板并编译 DLL。'));
    let exported = null;
    const build = element('button', '使用官方模板编译');
    build.hidden = true;
    build.onclick = async () => {
      build.disabled = save.disabled = close.disabled = true;
      try {
        const path = await invoke('build_vm43_operator', {package:exported});
        feedback.textContent = path ? '模块已生成 · ' + path : '已取消编译。';
      } catch (error) { feedback.textContent = String(error); }
      finally { build.disabled = save.disabled = close.disabled = false; }
    };
    const save = element('button', '选择目录并导出');
    save.onclick = async () => {
      save.disabled = close.disabled = true;
      try {
        if (!isTauri()) throw Error('请在 AgentCV 桌面端导出。');
        const {unavailable, ...payload} = plan;
        payload.ports = plan.ports.filter((_, index) => checks[index].checked);
        const path = await invoke('export_vm43_operator', {plan:payload});
        if (path) {
          exported = path;
          build.hidden = !/windows/i.test(navigator.userAgent);
        }
        feedback.textContent = path ? '已导出到 ' + path : '已取消目录选择。';
      } catch (error) { feedback.textContent = String(error); }
      finally { save.disabled = close.disabled = false; }
    };
    dialog.append(save, build);
  } catch (error) { feedback.textContent = error.message; }
  dialog.append(close, feedback);
  document.body.append(dialog);
  dialog.showModal();
}
