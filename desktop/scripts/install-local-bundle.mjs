import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

// Keep the previous bundle only while the verified replacement is installed.
// A failed rollback deliberately leaves its directory intact for recovery.
export async function installLocalBundle(prepared, destination) {
  const rollback = await fs.mkdtemp(path.join(path.dirname(destination), '.AgentCV-rollback-'));
  const previous = path.join(rollback, 'previous');
  let hadPrevious = false;
  try {
    await fs.rename(destination, previous);
    hadPrevious = true;
  } catch (error) {
    if (error.code !== 'ENOENT') {
      await fs.rm(rollback, {recursive: true, force: true});
      throw error;
    }
  }
  try {
    await fs.rename(prepared, destination);
  } catch (error) {
    if (hadPrevious) await fs.rename(previous, destination);
    await fs.rm(rollback, {recursive: true, force: true});
    throw error;
  }
  await fs.rm(rollback, {recursive: true, force: true});
}

function appPids(bundle) {
  const executable = path.join(bundle, 'Contents/MacOS/agentcv-desktop');
  const listing = execFileSync('ps', ['-axww', '-o', 'pid=', '-o', 'comm='], {encoding: 'utf8'});
  const pids = [];
  for (const row of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(.+)$/.exec(row);
    if (match?.[2] === executable) pids.push(Number(match[1]));
  }
  return pids;
}

export async function installVerifiedAgentCV(prepared, destination, desktop) {
  const version = JSON.parse(await fs.readFile(path.join(desktop, 'package.json'), 'utf8')).version;
  const running = appPids(destination);
  for (const pid of running) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  if (running.length) {
    const deadline = Date.now() + 5000;
    while (appPids(destination).length) {
      if (Date.now() >= deadline) throw Error('AgentCV 进程仍在运行，安装中止');
      await delay(100);
    }
  }
  await installLocalBundle(prepared, destination);
  const registration = spawnSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
    ['-f', destination], {stdio: 'inherit'});
  const receipt = {
    version, path: destination, backup: null, runningAppReplaced: running.length > 0,
    requiresQuit: false, fileTypeRegistered: registration.status === 0, builtAt: new Date().toISOString(),
  };
  await fs.writeFile(path.join(desktop, 'runtime/local-app-install.json'), JSON.stringify(receipt, null, 2) + '\n');
}
