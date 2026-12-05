import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { createTempDirectory, removeTempDirectory } from '../temp-project.js';

import { trustedCacheDirectory } from '../../../lib/shared/analysis/scan-cache-storage.js';
import { cachedRun, stats } from '../../../lib/shared/analysis/scan-cache.js';
import { resetCoverageNotes } from '../../../lib/shared/reporting/coverage-notes.js';

// Runs the Windows trust rule on every platform: the platform is stubbed and the profile is a temp folder.
function simulateWindowsProfile(context: TestContext) {
  const base = createTempDirectory('loadwise-cache-trust-');
  const profile = path.join(base, 'profile');
  const outside = path.join(base, 'outside');
  fs.mkdirSync(profile);
  fs.mkdirSync(outside);
  const variables = [
    'HOME',
    'USERPROFILE',
    'LOCALAPPDATA',
    'LOADWISE_NO_CACHE',
    'LOADWISE_EDITOR_SCAN',
    'LOADWISE_SCAN_CACHE_DEBUG',
    'LOADWISE_SCAN_CACHE_ROOT',
  ];
  const saved = variables.map((name) => [name, process.env[name]] as const);
  for (const name of variables) delete process.env[name];
  // os.homedir() reads HOME on POSIX and USERPROFILE on Windows.
  process.env.HOME = profile;
  process.env.USERPROFILE = profile;
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
  context.after(() => {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    removeTempDirectory(base);
  });
  return { profile, outside };
}

function rejectingFolders(): { folders: string[]; record: (folder: string) => void } {
  const folders: string[] = [];
  return { folders, record: (folder) => folders.push(folder) };
}

test('on Windows the scan cache is trusted only inside the user profile or LOCALAPPDATA', (context) => {
  const { profile, outside } = simulateWindowsProfile(context);
  const inside = path.join(profile, 'AppData', 'Local', 'loadwise', 'scan-results');
  assert.equal(trustedCacheDirectory(inside), inside);

  const shared = path.join(outside, 'cache', 'scan-results');
  const rejected = rejectingFolders();
  assert.equal(trustedCacheDirectory(shared, true, rejected.record), undefined);
  assert.deepEqual(rejected.folders, [path.dirname(shared)]);
  assert.equal(fs.existsSync(path.dirname(shared)), false);

  process.env.LOCALAPPDATA = outside;
  assert.equal(trustedCacheDirectory(shared), shared);
});

test('on Windows a junction inside the profile turns the cache off', (context) => {
  const { profile } = simulateWindowsProfile(context);
  const target = path.join(profile, 'target');
  const junction = path.join(profile, 'junction');
  fs.mkdirSync(target);
  fs.symlinkSync(target, junction, 'junction');
  const rejected = rejectingFolders();
  assert.equal(trustedCacheDirectory(path.join(junction, 'scan-results'), false, rejected.record), undefined);
  assert.deepEqual(rejected.folders, [junction]);
});

test('on Windows a cache root outside the profile bypasses the cache with a note naming it', async (context) => {
  const { outside } = simulateWindowsProfile(context);
  resetCoverageNotes();
  context.after(resetCoverageNotes);
  process.env.LOADWISE_SCAN_CACHE_ROOT = outside;
  const notes = context.mock.method(console, 'error', () => {});
  const bypassesBefore = stats.bypasses;
  const run = await cachedRun(['perf', '--json'], outside, async () => ({ code: 0, stdout: 'fresh', stderr: '' }));
  assert.equal(run.stdout, 'fresh');
  assert.equal(stats.bypasses - bypassesBefore, 1);
  assert.equal(notes.mock.callCount(), 1);
  const note = String(notes.mock.calls[0].arguments[0]);
  assert.ok(note.includes(JSON.stringify(outside)));
  assert.match(note, /outside your user profile/);
  assert.deepEqual(fs.readdirSync(outside), []);
});
