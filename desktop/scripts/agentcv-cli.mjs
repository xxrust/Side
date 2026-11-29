#!/usr/bin/env node
/**
 * Thin CLI companion runnable directly inside Ghostty (`agentcv <cmd> [args...]`).
 * Sends structured commands to the running AgentCV v2 Vision Stage over the
 * authenticated loopback Session Bridge (`AGENTCV_BRIDGE_URL`).
 */
const bridgeUrl = process.env.AGENTCV_BRIDGE_URL;
const token = process.env.AGENTCV_BRIDGE_TOKEN;

const [, , rawCmd, ...rest] = process.argv;
const command = (rawCmd || 'status').replace(/^\//, '').toLowerCase();

if (!bridgeUrl || !token) {
  process.stderr.write('agentcv: 当前终端未连接 AgentCV 会话（缺少 AGENTCV_BRIDGE_URL）。请从 AgentCV 终端内或通过「↗ 外部 Ghostty」启动。\n');
  process.exit(1);
}

async function main() {
  const response = await fetch(`${bridgeUrl.replace(/\/$/, '')}/command`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({command, args: rest, raw: [rawCmd, ...rest].filter(Boolean).join(' ')}),
    signal: AbortSignal.timeout(900_000),
  });
  const data = await response.json();
  if (!response.ok || data?.error) {
    process.stderr.write(`agentcv ${command}: ${data?.error || `HTTP ${response.status}`}\n`);
    process.exit(1);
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
