// Read the installed Codex's own index, restricted to this project's working directories.
import {spawn} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {JsonRpcPeer} from './json-rpc-peer.mjs';

function creationTime(thread) {
  // Codex reports whole seconds in thread/list. Its UUIDv7 carries milliseconds.
  if (thread.id[14] === '7') return parseInt(thread.id.slice(0, 13).replace('-', ''), 16);
  return thread.createdAt * 1000;
}

export function latestProjectThread(threads, cwd, since = 0) {
  const dir = realpathSync(cwd);
  const accepted = threads.filter(thread => {
    if (thread.source !== 'cli' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(thread.id)) return false;
    if (!thread.cwd || creationTime(thread) < since) return false;
    try { return realpathSync(thread.cwd) === dir; } catch { return false; }
  });
  return accepted.sort((a, b) => creationTime(b) - creationTime(a))[0]?.id || null;
}

async function lookup(codex, cwd, legacyCwd, since) {
  const child = spawn(codex, ['app-server'], {stdio:['pipe', 'pipe', 'ignore']});
  const rpc = new JsonRpcPeer(child.stdout, child.stdin);
  child.on('error', error => rpc.close(error));
  try {
    await rpc.call('initialize', {clientInfo:{name:'agentcv', version:'1'}, capabilities:{}}, 5000);
    rpc.notify('initialized', {});
    for (const path of new Set([cwd, legacyCwd].filter(Boolean))) {
      const {data} = await rpc.call('thread/list', {
        cwd:path, sourceKinds:['cli'], sortKey:'created_at', limit:20,
      }, 5000);
      const id = latestProjectThread(data || [], path, since);
      if (id) return id;
    }
    return null;
  } finally {
    child.stdin.end();
    child.kill();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [codex, cwd, legacyCwd, since] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(await lookup(codex, cwd, legacyCwd, Number(since) || 0)));
}
