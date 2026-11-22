import {spawn} from 'node:child_process';
import {JsonRpcPeer} from './json-rpc-peer.mjs';

// Isolated metadata conversation using the same local Antigravity CLI (agy) account.
export async function agyRole({modelId, prompt, systemPrompt, validate}) {
  const agyCommand = process.env.AGENTCV_AGY_PATH || 'agy';
  const child = spawn(agyCommand, ['acp', '--stdio'], {env: {...process.env}, stdio: ['pipe', 'pipe', 'pipe']});
  let text = '', sessionId;
  const rpc = new JsonRpcPeer(child.stdout, child.stdin, {
    request: async () => ({outcome: {outcome: 'cancelled'}}),
    notification: (method, p) => {
      if (method === 'session/update' && p.sessionId === sessionId && p.update?.sessionUpdate === 'agent_message_chunk' && p.update.content?.type === 'text') {
        text += p.update.content.text;
      }
    },
  });
  child.on('error', error => rpc.close(error));
  child.stderr.resume();
  const timer = setTimeout(() => { rpc.close(Error('图像管理员回复逾时，请重试')); child.kill(); }, 65_000);
  try {
    await rpc.call('initialize', {
      protocolVersion: 1,
      clientInfo: {name: 'agentcv-image-manager', version: '1.0.0'},
      clientCapabilities: {fs: {readTextFile: false, writeTextFile: false}, terminal: false},
    });
    const session = await rpc.call('session/new', {
      cwd: process.cwd(),
      mcpServers: [],
      systemPrompt: {mode: 'append', content: [{type: 'text', text: systemPrompt || '只分析提供的文字资料，不使用文件、终端或其他工具。'}]},
    });
    sessionId = session.sessionId;
    const models = session.models?.availableModels || [];
    if (!prompt) return {models};
    const chosen = models.find(m => m.modelId === modelId)
      || models.find(m => m.modelId === session.models?.currentModelId)
      || models[0];
    if (!chosen) throw Error('图像管理员模型不可用：' + modelId + '；请在管理员模型设置选择 AGY 回报的模型');
    await rpc.call('session/set_model', {sessionId, modelId: chosen.modelId});
    let next = prompt;
    for (let attempt = 0; attempt < 3; attempt++) {
      text = '';
      const result = await rpc.call('session/prompt', {sessionId, prompt: [{type: 'text', text: next}]});
      if (result.stopReason !== 'end_turn' || !text.trim()) throw Error('图像管理员未完成回复：' + result.stopReason);
      try {
        const checked = validate?.(text);
        return {text, checked, model: {provider: 'agy', modelId: chosen.modelId}, repairAttempts: attempt};
      } catch (error) {
        if (attempt === 2) throw error;
        next = '平台校验拒绝此候选，尚未套用任何资料。请修正后只返回完整 JSON。错误：' + error.message + '。可选字段未知时省略，不能填 null。';
      }
    }
  } catch (error) {
    throw Error(error.data?.details || error.message);
  } finally {
    clearTimeout(timer);
    rpc.close();
    child.stdin.end();
    child.kill();
  }
}
