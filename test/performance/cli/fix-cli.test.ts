import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { packagePath } from '../../../lib/shared/package-root.js';

const bin = path.resolve(import.meta.dirname, '../../../bin/loadwise.js');
const example = fs.readFileSync(packagePath('examples/slow.ts'), 'utf8');

function project(context: TestContext, source = example) {
  const base = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp', 'AI-Work') : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, 'loadwise-fix-cli-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'slow.ts'), source);
  const run = (args: string[], command = 'perf') =>
    spawnSync(process.execPath, [bin, command, ...args], { cwd: root, encoding: 'utf8' });
  return Object.assign(run, { root });
}

test('--fix --yes rewrites every fixable finding and the rescan comes back clean', (context) => {
  const run = project(context);
  const fixed = run(['slow.ts', '--fix', '--yes', '--engine', 'js']);
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.match(fixed.stdout, /Applied 3 of 3 automatic fix\(es\)\./);
  const rescan = run(['slow.ts', '--json', '--engine', 'js']);
  assert.equal(rescan.status, 0, rescan.stdout);
  assert.deepEqual(JSON.parse(rescan.stdout).findings, []);
});

test('--fix --yes leaves findings below --min-impact unchanged', (context) => {
  const run = project(context);
  const skipped = run(['slow.ts', '--fix', '--yes', '--min-impact', 'high', '--engine', 'js']);
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.doesNotMatch(skipped.stdout, /Applied [1-9]/);
  assert.equal(JSON.parse(run(['slow.ts', '--json', '--engine', 'js']).stdout).findings.length, 3);
});

test('--fix without a terminal asks for --yes instead of changing files', (context) => {
  const run = project(context);
  const refused = run(['slow.ts', '--fix', '--engine', 'js']);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--fix --yes/);
  assert.equal(refused.stdout, '');
});

test('--fix rejects options that print a report instead', (context) => {
  const run = project(context);
  for (const args of [['--fix', '--json'], ['--yes']]) {
    const result = run(['slow.ts', ...args]);
    assert.equal(result.status, 2, result.stdout);
  }
});

test('text reports and --fix print a control character from the scanned code as a placeholder', (context) => {
  const clear = '\u001b[2J';
  const marked = example.replace(
    'allowed.includes(order.customerId));',
    `allowed.includes(order.customerId)); // ${clear}`,
  );
  assert.notEqual(marked, example);
  const run = project(context, marked);
  fs.writeFileSync(path.join(run.root, 'package.json'), '{}');
  const json = run(['slow.ts', '--json', '--engine', 'js']);
  assert.ok(json.stdout.includes('\\u001b[2J'), 'JSON keeps the exact text');
  for (const result of [
    run(['slow.ts', '--engine', 'js']),
    run(['.', '--only', 'perf'], 'check'),
    run(['slow.ts', '--fix', '--yes', '--engine', 'js']),
  ]) {
    assert.ok(result.stdout.includes('\uFFFD[2J'), result.stdout);
    assert.ok(!result.stdout.includes('\u001b'), result.stdout);
  }
});
