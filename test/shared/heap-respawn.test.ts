import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { shouldRespawnWithLargerHeap } from '../../lib/shared/system/heap-limit.js';
import { packageRoot } from '../../lib/shared/package-root.js';

const root = packageRoot;
const bin = path.join(root, 'dist/bin/loadwise.js');
const watchTimeoutMs = 60000;

// The test runner caps every test process through NODE_OPTIONS, which would stop the checker re-spawning, so both
// the skip decision and the watch command run with that flag removed.
function withoutHeapCap(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const nodeOptions = (env.NODE_OPTIONS ?? '')
    .replaceAll(/(^|\s)--max[-_]old[-_]space[-_]size(=\S*|\s+\S+)?/g, ' ')
    .trim();
  const { NODE_OPTIONS: _capped, ...rest } = env;
  return nodeOptions ? { ...rest, NODE_OPTIONS: nodeOptions } : rest;
}

const uncappedEnv = withoutHeapCap(process.env);

// Windows has no catchable SIGTERM, and a machine whose default heap is already large never re-spawns.
const skip =
  process.platform === 'win32' || !shouldRespawnWithLargerHeap(uncappedEnv)
    ? 'needs POSIX signals and a re-spawned checker'
    : false;

test('the runner heap cap is removed from the watch test environment', () => {
  const env = withoutHeapCap({ NODE_OPTIONS: '--no-warnings --max-old-space-size=4096' });
  assert.equal(env.NODE_OPTIONS, '--no-warnings');
  assert.equal(withoutHeapCap({ NODE_OPTIONS: '--max-old-space-size=4096', KEEP: '1' }).NODE_OPTIONS, undefined);
  assert.equal(withoutHeapCap({ KEEP: '1' }).KEEP, '1');
});

test('stopping a re-spawned watch run also stops the watcher it started', { skip }, async (context) => {
  // Its own process group, so a failed wait or a regression cannot leave the watcher holding this test process open.
  const child = spawn(process.execPath, [bin, 'perf', '--watch', '-p', 'examples/tsconfig.json'], {
    cwd: root,
    env: uncappedEnv,
    detached: true,
  });
  context.after(() => {
    try {
      process.kill(-Number(child.pid), 'SIGKILL');
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
    }
  });
  let stdout = '';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('watch produced no result')), watchTimeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (!/file\(s\) checked/.test(stdout)) return;
      clearTimeout(timer);
      resolve();
    });
  });
  child.kill('SIGTERM');
  // 'close' waits for every holder of the output pipes, so an orphaned watcher would keep it from firing.
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the re-spawned watcher kept running')), watchTimeoutMs);
    child.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
  });
});
