// Offline entry point for batch exports and parity checks on a saved project.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {vmExportPlan} from '../src/v2/vm-export-plan.js';

const [projectPath, nodeId, destination, ...portNames] = process.argv.slice(2);
try {
  if (!destination) throw Error('用法: node export-vm43.mjs <.agentcv 工程> <节点 ID> <已有输出目录> [输出端口…]');
  const file = fs.statSync(projectPath).isDirectory() ? path.join(projectPath, 'manifest.agentcv.json') : projectPath;
  const document = JSON.parse(fs.readFileSync(file, 'utf8'));
  const {unavailable, ...plan} = vmExportPlan((document.project || document).purposeScheme, nodeId);
  if (portNames.length) {
    const wanted = new Set(portNames);
    plan.ports = plan.ports.filter(port => wanted.delete(port.port));
    if (wanted.size) throw Error('没有这些输出端口 · ' + [...wanted].join('、'));
  }
  const repo = path.resolve(import.meta.dirname, '../..');
  const exe = process.platform === 'win32' ? 'agentcv-desktop.exe' : 'agentcv-desktop';
  const binary = [process.env.AGENTCV_BIN, path.join(repo, 'AgentCV.app/Contents/MacOS', exe),
    path.join(repo, 'desktop/src-tauri/target/release', exe)].find(p => p && fs.existsSync(p));
  if (!binary) throw Error('找不到已构建的 AgentCV。请用 AGENTCV_BIN 指定本机可执行文件。');
  const result = spawnSync(binary, ['--write-vm43', path.resolve(destination)], {encoding:'utf8', input:JSON.stringify(plan)});
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stderr || '导出失败');
  process.stdout.write(result.stdout);
} catch (error) { console.error(error.message); process.exitCode = 1; }
