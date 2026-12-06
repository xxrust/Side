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
        instructions: 'Operate the current AgentCV project through its tools. For 运行本图 / 运行算法 call run_inspection(scope="current"); for 全图集 use scope="dataset". Read existing measurements with get_inspection_result, inspect nodes and edges with get_project_context, and persist requested changes with save_project. For scheme creation or changes to a node’s selection or decisions, review L1 before delivery with review_node_documentation. Read the affected nodes by node_id and check their text against the implemented selection rule, plausible competing feature, evidence and failure behavior; for aggregation check the decision rule and missing inputs. Pin L1 examples to a named reference image. Map seeds, ROI and search limits back onto its original pixels, and show actual intermediate outputs for thresholding and filtering in processing order. Use the session CLI figure <PNG path> <caption> to register each real raster and insert the returned Markdown line in the article. Resolve missing or summary-only explanations with set_node_documentation, then read them back. A successful run is already the real inspection. The session CLI also supports node "$AGENTCV_CLI_SCRIPT" tools, call, run, batch, save, and open <absolute project path>; switching projects hands control to that project’s session. Use Computer Use only for explicit visual UI checks or interactions without a programmatic entry point. If a tool fails, report its error before attempting another run.',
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
