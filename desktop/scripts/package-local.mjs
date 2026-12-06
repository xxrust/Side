// Verify the build before stopping the installed app for replacement.
import fs from 'node:fs/promises';
import {deepStrictEqual} from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {installVerifiedAgentCV} from './install-local-bundle.mjs';
const desktop=path.resolve(import.meta.dirname,'..'),repo=path.dirname(desktop);
const cli=path.join(desktop,'node_modules/.bin/tauri'),staging=path.join(desktop,'runtime/local-package-target');
function run(cmd,args,env=process.env){const r=spawnSync(cmd,args,{cwd:desktop,stdio:'inherit',env});if(r.error)throw r.error;if(r.status!==0)throw Error(cmd+' exited '+r.status);}

async function smokeSignedRustOperator(bundle) {
 const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'agentcv-bundle-smoke-'));
 try {
  // An 8-bit 1×1 BMP with a two-entry grayscale palette and a padded row.
  const bmp = Buffer.alloc(66);
  bmp.write('BM');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(62, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1, 18);
  bmp.writeInt32LE(1, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(8, 28);
  bmp.writeUInt32LE(4, 34);
  bmp.writeUInt32LE(2, 46);
  bmp.fill(41, 58, 61);
  bmp[62] = 1;

  const request = {
   language: 'rust',
   code: `fn run(ctx: &mut Context) -> Result<(), String> {
    let pixel = ctx.image.gray_at(0, 0) + 1;
    ctx.set_result_json(&JsonBuilder::object().field("pixel", pixel).build());
    Ok(())
   }`,
   images: [{id:'smoke', width:1, height:1, dataUrl:'data:image/bmp;base64,' + bmp.toString('base64')}],
   sourceBinding: {images:[{imageId:'smoke', width:1, height:1}]}
  };
  // Compile into an empty cache so this tests a newly built dylib.
  const child = spawnSync(path.join(bundle, 'Contents/MacOS/agentcv-desktop'), ['--cv-resident-headless'], {
   cwd: desktop,
   env: {...process.env, TMPDIR:tmp},
   input: JSON.stringify({id:1, op:'execute', request}) + '\n',
   encoding: 'utf8',
   timeout: 60_000,
   killSignal: 'SIGKILL'
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error(`resident exited with ${child.signal || child.status}: ${child.stderr.trim()}`);
  const res = JSON.parse(child.stdout);
  if (res.id !== 1 || res.result?.status !== 'SUCCEEDED' || res.result?.backend !== 'rust-dylib') {
   throw Error(res.error || res.result?.error || `unexpected response: ${child.stdout.trim()}`);
  }
  deepStrictEqual(res.result.result, {pixel:42});
 } catch (error) {
  throw Error(`Signed AgentCV.app rust-dylib smoke test failed: ${error.message}`, {cause:error});
 } finally {
  await fs.rm(tmp, {recursive:true, force:true});
 }
}

run(process.execPath,[path.join(desktop,'scripts/check-selection-regression.mjs')]);
run(cli,['build','--no-bundle']);
await fs.mkdir(path.join(staging,'release'),{recursive:true});
await fs.copyFile(path.join(desktop,'src-tauri/target/release/agentcv-desktop'),path.join(staging,'release/agentcv-desktop'));
run(cli,['bundle','--bundles','app'],{...process.env,CARGO_TARGET_DIR:staging});
const bundle=path.join(staging,'release/bundle/macos/AgentCV.app'),target=path.join(repo,'AgentCV.app');
run('codesign',['--verify','--deep','--strict',bundle]);
await smokeSignedRustOperator(bundle);
const temporary=path.join(repo,`.AgentCV-install-${process.pid}.app`);
run('ditto',[bundle,temporary]);run('codesign',['--verify','--deep','--strict',temporary]);
await installVerifiedAgentCV(temporary, target, desktop);
await fs.rm(bundle,{recursive:true,force:true});
run('open',[target]);
console.log('已安装并打开 '+target);
