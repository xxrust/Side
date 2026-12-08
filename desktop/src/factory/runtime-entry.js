import './runtime-hmi.css';
import {FactoryRuntimeHmi} from './runtime-hmi.js';

const mount = document.getElementById('factory-runtime-root');

async function boot() {
  let bundle = null;
  try {
    const resp = await fetch('/sample-padc.agentcv-bundle.json');
    if (resp.ok) bundle = await resp.json();
  } catch { /* fallback to picker */ }

  if (bundle?.schema === 'agentcv-factory-bundle-1') {
    new FactoryRuntimeHmi(mount, {bundle});
    return;
  }

  mount.innerHTML = `<div style="display:grid;place-items:center;height:100vh;background:#07090d;color:#e2e8f0;font-family:system-ui,sans-serif">
    <div style="text-align:center;max-width:440px;padding:24px;border:1px solid #263142;border-radius:10px;background:#0d1118">
      <h2 style="margin:0 0 8px">AgentCV Factory Runtime HMI</h2>
      <p style="color:#94a3b8;font-size:13px;margin:0 0 16px">请选择由 AgentCV Studio 导出的离线配方包（.agentcv-bundle.json）</p>
      <input id="bundle-pick" type="file" accept=".json,.agentcv-bundle" style="color:#cbd5e1">
    </div>
  </div>`;
  mount.querySelector('#bundle-pick')?.addEventListener('change', async ev => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const loaded = JSON.parse(await file.text());
    new FactoryRuntimeHmi(mount, {bundle: loaded});
  });
}

boot();
