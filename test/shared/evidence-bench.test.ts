import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { packagePath } from '../../lib/shared/package-root.js';

test('dedicated evidence benchmark reports findings and clean controls for each input type', () => {
  const run = spawnSync(process.execPath, [packagePath('dist/bench/evidence/runner.js'), '--json'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const report = JSON.parse(run.stdout);
  assert.equal(report.cases.length, 10);
  assert.ok(report.cases.every(({ passed }: { passed: boolean }) => passed));
  assert.deepEqual(report.profiles, {
    migrations: { expectedFindings: 2, matchedFindings: 2, unexpectedFindings: 0, cleanControls: 2, passedControls: 2 },
    contracts: { expectedFindings: 2, matchedFindings: 2, unexpectedFindings: 0, cleanControls: 1, passedControls: 1 },
    plans: { expectedFindings: 2, matchedFindings: 2, unexpectedFindings: 0, cleanControls: 2, passedControls: 2 },
  });
});
