import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {agentTools,systemPrompt} from '../src/agent-contract.js';
import operationGuide from '../src/operation-guide.generated.js';

test('human guide and shipped agent contract derive from the current source and every skill reference exists',async()=>{
 const read=relative=>fs.readFile(new URL(relative,import.meta.url),'utf8');
 assert.equal(operationGuide,await read('../../docs/AgentCV-操作指南.md'));
 const manifest=JSON.parse(await read('../scripts/runtime-contract-manifest.json')),version=JSON.parse(await read('../package.json')).version;
 assert.equal(manifest.version,version);assert.equal(manifest.toolCount,agentTools.length);assert.deepEqual(JSON.parse(await read('../scripts/agent-contract.json')),{tools:agentTools,systemPrompt});
 const names=new Set(agentTools.map(t=>t.function.name));for(const name of ['get_project_understanding','propose_project_understanding','bind_scheme_understanding','record_understanding_observation','get_engineering_experience','search_engineering_experience','get_project_resources','get_release_status','prepare_release'])assert.ok(names.has(name),name);
 for(const name of ['confirm_understanding','review_understanding_observation','publish_release','register_deployment'])assert.equal(names.has(name),false,'human decisions have no agent tool: '+name);
 for(const entry of manifest.skills){const source=await read('../'+entry.path);assert.equal(createHash('sha256').update(source).digest('hex'),entry.sha256,entry.path);for(const link of source.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)){if(/^(?:https?:|app:)/.test(link[1]))continue;await fs.access(new URL(link[1],new URL('../'+entry.path,import.meta.url)));}}
});
