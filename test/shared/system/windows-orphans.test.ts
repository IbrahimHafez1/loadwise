import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import path from 'node:path';
import { killOrphanedDescendants } from '../../../lib/shared/system/windows-orphans.js';
import { buildCleanupScript, gitRootFromExecutable } from '../../../lib/shared/system/windows-orphans-script.js';

const nodeRoot = path.dirname(process.execPath);
const skip = process.platform === 'win32' ? false : 'Windows only';
const idleChildCount = 8;
const spawnIntervalMs = 100;
const spawnerLifetimeMs = 20_000;
const treeStartupMs = 3000;
const settleMs = 1500;
const bystanderAgeMs = 60_000;
const leaderLifetimeMs = 30_000;

// Every process in a test tree carries the marker in its command line, so survivors can be found and removed
// without touching anything else.
function markedProcessIds(marker: string): number[] {
  const query = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${marker}*' -and $_.ProcessId -ne $PID } | ForEach-Object { $_.ProcessId }`;
  const listing = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return listing.stdout.split(/\s+/).filter(Boolean).map(Number);
}

function stopMarked(marker: string): void {
  for (const id of markedProcessIds(marker)) {
    try {
      process.kill(id);
    } catch {
      // Already gone.
    }
  }
}

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const idleScript = (marker: string) => `/* ${marker} */ setInterval(() => {}, 1000);`;

// A leader that starts the given child scripts, then is killed like Node kills a timed-out `git.exe` wrapper.
async function orphanTree(marker: string, childScripts: string[]): Promise<{ leaderPid: number; startedAt: Date }> {
  const startedAt = new Date();
  // Detached children leave the job object libuv gives the leader, which would otherwise stop them with it.
  const leaderScript = `/* ${marker} */ const { spawn } = require('node:child_process');
    for (const script of ${JSON.stringify(childScripts)}) spawn(process.execPath, ['-e', script], { stdio: 'ignore', windowsHide: true, detached: true });
    setInterval(() => {}, 1000);`;
  const leader = spawn(process.execPath, ['-e', leaderScript], { stdio: 'ignore', windowsHide: true });
  await pause(treeStartupMs);
  leader.kill();
  await pause(200);
  return { leaderPid: Number(leader.pid), startedAt };
}

test('killOrphanedDescendants stops the descendants of a process that is already gone', { skip }, async (context) => {
  const marker = `loadwise-orphans-${randomUUID()}`;
  context.after(() => stopMarked(marker));
  const { leaderPid, startedAt } = await orphanTree(marker, [idleScript(marker), idleScript(marker)]);
  assert.equal(markedProcessIds(marker).length, 2);
  killOrphanedDescendants(leaderPid, startedAt, new Date(), nodeRoot);
  await pause(settleMs);
  assert.deepEqual(markedProcessIds(marker), []);
});

test('killOrphanedDescendants also stops children started while it cleans up', { skip }, async (context) => {
  const marker = `loadwise-orphans-${randomUUID()}`;
  context.after(() => stopMarked(marker));
  // The spawner comes last, so it is stopped after the idle children and keeps starting children meanwhile.
  const spawnerScript = `/* ${marker} */ const { spawn } = require('node:child_process');
    setInterval(() => spawn(process.execPath, ['-e', ${JSON.stringify(idleScript(marker))}], { stdio: 'ignore', windowsHide: true, detached: true }), ${spawnIntervalMs});
    setTimeout(() => process.exit(), ${spawnerLifetimeMs});`;
  const idleScripts = Array.from({ length: idleChildCount }, () => idleScript(marker));
  const { leaderPid, startedAt } = await orphanTree(marker, [...idleScripts, spawnerScript]);
  killOrphanedDescendants(leaderPid, startedAt, new Date(), nodeRoot);
  await pause(settleMs);
  assert.deepEqual(markedProcessIds(marker), []);
});

test('killOrphanedDescendants leaves a process that only shares the leader id alone', { skip }, async (context) => {
  const marker = `loadwise-orphans-${randomUUID()}`;
  context.after(() => stopMarked(marker));
  // This test process plays a leader whose life ended before the bystander began: the bystander's parent id
  // matches it, but it was created after the leader was gone, so it cannot be its child.
  const bystander = spawn(process.execPath, ['-e', idleScript(marker)], { stdio: 'ignore', windowsHide: true });
  await pause(treeStartupMs);
  const startedAt = new Date(Date.now() - bystanderAgeMs);
  const endedAt = new Date(Date.now() - leaderLifetimeMs);
  killOrphanedDescendants(process.pid, startedAt, endedAt, nodeRoot);
  await pause(settleMs);
  assert.deepEqual(markedProcessIds(marker), [Number(bystander.pid)]);
});

test('the cleanup script rejects children created after any parent was stopped', () => {
  const script = buildCleanupScript(42, new Date(0), new Date(1000), 'C:\\Git');
  // A stopped process keeps its entry so genuine children stay findable, but records when it was stopped.
  assert.match(script, /\$ended = @\{ \$leader = \$endedAt \}/);
  assert.match(
    script,
    /Stop-Process -InputObject \$live[^\n]*\n\s*\$live\.WaitForExit\(\)[\s\S]*?\$ended\[\[int\]\$process\.ProcessId\] = Get-Date/,
  );
  assert.match(script, /\$parentEnded = \$ended\[\[int\]\$process\.ParentProcessId\]/);
  assert.match(script, /\$process\.CreationDate -ge \$parentEnded\) \{ continue \}/);
});

test(
  'killOrphanedDescendants never stops a process whose executable is outside the given Git root',
  { skip },
  async (context) => {
    const marker = `loadwise-orphans-${randomUUID()}`;
    context.after(() => stopMarked(marker));
    const { leaderPid, startedAt } = await orphanTree(marker, [idleScript(marker)]);
    const children = markedProcessIds(marker);
    assert.equal(children.length, 1);
    killOrphanedDescendants(leaderPid, startedAt, new Date(), path.join(nodeRoot, 'not-the-git-root'));
    await pause(settleMs);
    assert.deepEqual(markedProcessIds(marker), children);
  },
);

test('the cleanup script only selects executables under the normalised Git root, case-insensitively', () => {
  const script = buildCleanupScript(42, new Date(0), new Date(1000), 'C:\\Program Files\\Git\\');
  assert.match(script, /\$root = 'c:\\program files\\git\\'/);
  assert.match(script, /\$_\.ExecutablePath\.Replace\('\/', '\\'\)\.ToLowerInvariant\(\)\.StartsWith\(\$root\)/);
});

test('gitRootFromExecutable maps the git launchers to the installation root and rejects unknown layouts', () => {
  const root = 'C:\\Program Files\\Git';
  assert.equal(gitRootFromExecutable(`${root}\\cmd\\git.exe`), root);
  assert.equal(gitRootFromExecutable(`${root}\\bin\\git.exe`), root);
  assert.equal(gitRootFromExecutable(`${root}\\mingw64\\bin\\git.exe`), root);
  assert.equal(gitRootFromExecutable('C:\\tools\\git.exe'), undefined);
  assert.equal(gitRootFromExecutable('C:\\bin\\git.exe'), undefined);
});
