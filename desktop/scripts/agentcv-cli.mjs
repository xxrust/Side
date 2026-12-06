#!/usr/bin/env node
/**
 * Thin CLI companion runnable directly inside Ghostty (`agentcv <cmd> [args...]`).
 * Sends structured commands to the running AgentCV v2 Vision Stage over the
 * authenticated loopback Session Bridge (`AGENTCV_BRIDGE_URL`).
 */
import {basename, resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
const bridgeUrl = process.env.AGENTCV_BRIDGE_URL;
const token = process.env.AGENTCV_BRIDGE_TOKEN;

const [, , rawCmd, ...rest] = process.argv;
const command = (rawCmd || 'status').replace(/^\//, '').toLowerCase();

if (!bridgeUrl || !token) {
  process.stderr.write('agentcv: 当前终端未连接 AgentCV 会话（缺少 AGENTCV_BRIDGE_URL）。请从 AgentCV 终端内或通过「↗ 外部 Ghostty」启动。\n');
  process.exit(1);
}

async function main() {
  let rpc;
  if (command === 'tools') rpc = {method:'tools/list'};
  if (command === 'figure') {
    const [file, ...words] = rest;
    if (!file || !words.length) throw Error('用法：figure 图片.png 图注');
    const bytes = await readFile(resolve(file));
    rpc = {method:'tools/call', params:{name:'register_documentation_figure', arguments:{
      name:basename(file), caption:words.join(' '), png_base64:bytes.toString('base64'),
    }}};
  }
  if (command === 'call') {
    if (!rest[0]) throw Error('用法：call 工具名 [JSON 参数]');
    rpc = {method:'tools/call',params:{name:rest[0],arguments:JSON.parse(rest[1] || '{}')}};
  }
  if (command === 'run' || command === 'batch') {
    rpc = {method:'tools/call',params:{name:'run_inspection',arguments:{scope:command === 'run' ? 'current' : 'dataset'}}};
  }
  if (command === 'save') {
    rpc = {method:'tools/call',params:{name:'save_project',arguments:rest.length ? {path:resolve(rest.join(' '))} : {}}};
  }
  const response = await fetch(`${bridgeUrl.replace(/\/$/, '')}/${rpc ? 'mcp' : 'command'}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(rpc || {command, args: rest, raw: command==='import' && rest.length && !(rest.length===1 && rest[0]==='folder')
      ? 'import '+rest.map(p=>"'"+resolve(p).replaceAll("'","'\\''")+"'").join(' ')
      : [rawCmd, ...rest].filter(Boolean).join(' ')}),
    signal: AbortSignal.timeout(900_000),
  });
  const data = await response.json();
  if (!response.ok || data?.error) {
    process.stderr.write(`agentcv ${command}: ${data?.error || `HTTP ${response.status}`}\n`);
    process.exit(1);
  }
  if (data?.isError) process.exitCode = 1;
  if (rpc?.method === 'tools/call' && data?.content?.length === 1 && data.content[0].type === 'text') {
    process.stdout.write(data.content[0].text + '\n');
    return;
  }
  if (typeof data?.text === 'string' && data.text.length) {
    process.stdout.write(data.text.endsWith('\n') ? data.text : `${data.text}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  }
}

main().catch(err => {
  process.stderr.write(`agentcv ${command}: ${err.message}\n`);
  process.exit(1);
});
