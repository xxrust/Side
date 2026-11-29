#!/usr/bin/env node
import {JsonRpcPeer} from './json-rpc-peer.mjs';

/**
 * Stdio MCP server for Ghostty CLI sessions (`codex`, `agy`, `claude`).
 * Relays `initialize`, `ping`, `tools/list`, and `tools/call` to the local
 * AgentCV Rust Session Bridge (`127.0.0.1:<port>/mcp`) with Bearer auth and
 * a 15-minute ceiling so long CV runs and human approvals never drop.
 */
const bridgeUrl = process.env.AGENTCV_BRIDGE_URL;
const token = process.env.AGENTCV_BRIDGE_TOKEN;
const timeoutMs = Math.max(120_000, Number(process.env.AGENTCV_MCP_TIMEOUT_MS) || 900_000);

if (!bridgeUrl || !token) {
  process.stderr.write('agentcv-mcp: 缺少 AGENTCV_BRIDGE_URL 或 AGENTCV_BRIDGE_TOKEN 环境变量\n');
  process.exit(1);
}

new JsonRpcPeer(process.stdin, process.stdout, {
  async request(method, params) {
    if (method === 'initialize') {
      return {
        protocolVersion: '2024-11-05',
        capabilities: {tools: {}},
        serverInfo: {name: 'agentcv', version: '2.0.0'},
      };
    }
    if (method === 'ping') return {};
    const response = await fetch(`${bridgeUrl.replace(/\/$/, '')}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({method, params: params ?? {}}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const result = await response.json();
    if (!response.ok || result?.error) {
      throw new Error(typeof result?.error === 'string' ? result.error : (result?.error?.message || `MCP bridge HTTP ${response.status}`));
    }
    return result;
  },
});
