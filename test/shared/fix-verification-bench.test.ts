import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { packagePath } from '../../lib/shared/package-root.js';

test('the earlier-file split benchmark records fewer config reads and program builds than uncached verification', () => {
  const run = spawnSync(
    process.execPath,
    [packagePath('bench/fix-verification.mjs'), '--scenario', 'earlier-file-error'],
    { encoding: 'utf8', timeout: 90_000, windowsHide: true },
  );
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  // The same fixture on c07c71f5 reads the config six times and constructs twelve programs.
  assert.ok(result.configReads > 0 && result.configReads < 6, `Unexpected config reads: ${result.configReads}`);
  assert.ok(result.programs > 0 && result.programs < 12, `Unexpected program builds: ${result.programs}`);
});
