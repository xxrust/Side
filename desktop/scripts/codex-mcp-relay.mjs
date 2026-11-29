import {JsonRpcPeer} from './json-rpc-peer.mjs';

// Session-scoped capability. The bridge validates the token and tool allowlist.
const endpoint = process.env.AGENTCV_MCP_ENDPOINT;
const token = process.env.AGENTCV_MCP_TOKEN;
const timeoutMs = Math.max(120_000, Number(process.env.AGENTCV_MCP_TIMEOUT_MS) || 960_000);
new JsonRpcPeer(process.stdin, process.stdout, {
  async request(method, params) {
    const response = await fetch(endpoint, {
      method:'POST', headers:{authorization:`Bearer ${token}`, 'content-type':'application/json'},
      body:JSON.stringify({method, params}), signal:AbortSignal.timeout(timeoutMs),
    });
    const result = await response.json();
    if (!response.ok || result.error) throw new Error(result.error || `MCP relay HTTP ${response.status}`);
    return result;
  },
});
