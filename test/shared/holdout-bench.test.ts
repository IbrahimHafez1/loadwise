import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { packagePath } from '../../lib/shared/package-root.js';
import { pillarOfRule } from '../../lib/shared/rule-registry.js';
import { tempProject } from './temp-project.js';

function runHoldout(context: test.TestContext, incompleteNative = false) {
  const file = 'sample.ts';
  const text = 'const observed = true;\n';
  const digest = (input: string) => createHash('sha256').update(input).digest('hex');
  const manifest = JSON.stringify([
    {
      repository: 'owner/repository',
      commit: 'fixed-pin',
      path: file,
      file,
      sha256: digest(text),
      checks: [
        { rule: 'perf-rule', line: 1, anchor: 'const observed', expected: 1, engines: ['js', 'native'] },
        { rule: 'rel-rule', line: 1, anchor: 'const observed', expected: 1, checker: 'rel' },
      ],
    },
  ]);
  const root = tempProject(context, {
    'package.json': '{"type":"module"}',
    'dist/bench/holdout/runner.js': fs.readFileSync(packagePath('dist/bench/holdout/runner.js'), 'utf8'),
    'dist/lib/shared/package-root.js': fs.readFileSync(packagePath('dist/lib/shared/package-root.js'), 'utf8'),
    'bench/holdout/manifest.json': manifest,
    [`AI-Work/loadwise-heldout-upstream/${digest(manifest)}/${file}`]: text,
    'dist/bin/loadwise.js': `
const [checker, file, , engine] = process.argv.slice(2);
const incomplete = engine === 'native' && ${incompleteNative};
console.log(JSON.stringify({ engine, scannedFiles: incomplete ? 0 : 1,
  skippedFiles: incomplete ? [{ file, reason: 'synthetic skip' }] : [],
  findings: [{ id: 'finding', ruleId: checker + '-rule', file, line: 1 }],
}));
if (incomplete) process.exitCode = 2;
`,
  });
  return spawnSync(process.execPath, [path.join(root, 'dist/bench/holdout/runner.js'), '--strict', '--json'], {
    cwd: root,
    env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root },
    encoding: 'utf8',
  });
}

test('the pinned holdout selects rules reported by each check’s selected checker', () => {
  const manifest: {
    file: string;
    checks?: { rule: string; checker?: 'perf' | 'rel' }[];
  }[] = JSON.parse(fs.readFileSync(packagePath('bench/holdout/manifest.json'), 'utf8'));
  for (const entry of manifest) {
    for (const { rule, checker = 'perf' } of entry.checks ?? []) {
      const pillar = checker === 'rel' ? 'reliability' : 'performance';
      assert.equal(pillarOfRule(rule), pillar, `${entry.file}: ${checker} does not report ${rule}`);
    }
  }
});

test('holdout scans each reviewed checker and engine combination', (context) => {
  const run = runHoldout(context);
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.deepEqual(
    report.diagnostics
      .map(({ checker, engine, verdict }: Record<string, string>) => [checker, engine, verdict].join('/'))
      .sort(),
    ['perf/js/pass', 'perf/native/pass', 'rel/js/pass'],
  );
});

test('holdout treats an unavailable or partially scanned engine as incomplete', (context) => {
  const run = runHoldout(context, true);
  assert.equal(run.status, 2, run.stderr || run.stdout);
  const report = JSON.parse(run.stdout);
  assert.ok(
    report.coverage.some(
      ({ engine, coverage }: Record<string, string>) => engine === 'native' && coverage === 'incomplete',
    ),
  );
  assert.ok(report.diagnostics.every(({ engine }: Record<string, string>) => engine !== 'native'));
});
