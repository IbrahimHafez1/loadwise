import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempProject } from './temp-project.js';
import type { Finding } from '../../lib/shared/types.js';

const cli = path.resolve(import.meta.dirname, '../../bin/loadwise.js');

function run(directory: string, ...args: string[]) {
  return spawnSync(process.execPath, args, { cwd: directory, encoding: 'utf8', windowsHide: true });
}

function unusedExports(directory: string): Finding[] {
  const scan = run(directory, cli, 'maint', '.', '--include-contextual', '--json');
  assert.ok(scan.stdout, scan.stderr);
  const report: { findings: Finding[] } = JSON.parse(scan.stdout);
  return report.findings.filter(({ ruleId }) => ruleId === 'unused-export');
}

function bulkFix(directory: string): void {
  const result = run(directory, cli, 'maint', '.', '--include-contextual', '--fix', '--yes');
  assert.equal(result.status, 0, result.stderr);
}

function assertManualExports(directory: string, names: readonly string[]): void {
  const findings = unusedExports(directory);
  const ids = names.map((name) => {
    const finding = findings.find(({ exportName }) => exportName === name);
    assert.ok(finding?.id, name);
    assert.equal(finding.fix, undefined, name);
    return finding.id;
  });
  const result = run(directory, cli, 'maint', '.', '--include-contextual', '--fix', '--only', ids.join(','), '--json');
  assert.equal(result.status, 2, result.stderr);
  const report: { applied: string[]; failed: { id: string; reason: string }[] } = JSON.parse(result.stdout);
  assert.deepEqual(report.applied, []);
  assert.deepEqual(
    report.failed.map(({ id }) => id),
    ids,
  );
  for (const { reason } of report.failed) assert.match(reason, /needs a manual change/);
}

test('public export findings remain manual in the final CLI report', (context) => {
  const directory = tempProject(context, {
    'package.json': '{"name":"fixture-public-package","version":"1.0.0","type":"module","main":"src/index.ts"}',
    'src/index.ts': "import { run } from './helpers.ts'; export const entry = run();",
    'src/helpers.ts': [
      'export interface Payload { count: number }',
      'export type Options = { extra: number };',
      'export default function hidden() { return 0; }',
      'export const left = 2, right = 3;',
      'export function run() {',
      '  const payload: Payload = { count: left };',
      '  const options: Options = { extra: right };',
      '  return payload.count + options.extra;',
      '}',
    ].join('\n'),
  });
  const filename = path.join(directory, 'src', 'helpers.ts');
  const original = fs.readFileSync(filename);
  assertManualExports(directory, ['Payload', 'Options', 'default', 'left', 'right']);
  assert.deepEqual(fs.readFileSync(filename), original);
});

test('named exports remain manual when removal affects module identity or consumers are unknown', async (context) => {
  const namedExports = 'const hidden = 11; const keep = 31;\nexport { hidden, keep };\nconsole.log(hidden);';
  const variants = [
    {
      name: 'sole named export is the last module marker',
      main: "import './helpers.mjs';",
      helpers: 'const hidden = 11;\nexport { hidden };\nconsole.log(hidden);',
    },
    {
      name: 'dynamic import target is unknown',
      main: "import { keep } from './helpers.mjs'; console.log(keep); export function load(name) { return import(name); }",
      helpers: namedExports,
    },
    {
      name: 'module reflects its exports',
      main: "import { keep } from './helpers.mjs'; console.log(keep);",
      helpers: namedExports + "\nif (typeof module !== 'undefined') Reflect.ownKeys(module.exports);",
    },
  ];
  for (const { name, main, helpers } of variants) {
    await context.test(name, (nested) => {
      const directory = tempProject(nested, {
        'package.json': '{"name":"fixture-private-app","private":true,"type":"module"}',
        'src/index.mjs': main,
        'src/helpers.mjs': helpers,
      });
      const filename = path.join(directory, 'src', 'helpers.mjs');
      const original = fs.readFileSync(filename);
      assertManualExports(directory, ['hidden']);
      assert.deepEqual(fs.readFileSync(filename), original);
    });
  }
});

test('an approved named export edit keeps the sibling and module runtime behavior', (context) => {
  const directory = tempProject(context, {
    'package.json': '{"name":"fixture-private-app","private":true,"type":"module"}',
    'src/index.mjs': "import { keep, run } from './helpers.mjs'; console.log(JSON.stringify([keep, run()]));",
    'src/helpers.mjs': [
      'const hidden = 11;',
      'const keep = 31;',
      'export { hidden, keep };',
      'export function run() { return hidden + keep; }',
    ].join('\n'),
  });
  const filename = path.join(directory, 'src', 'helpers.mjs');
  const original = fs.readFileSync(filename, 'utf8');
  const output = run(directory, 'src/index.mjs');
  assert.equal(output.status, 0, output.stderr);
  assert.equal(output.stdout.trim(), '[31,42]');
  const [finding] = unusedExports(directory).filter(({ exportName }) => exportName === 'hidden');
  assert.ok(finding?.id);
  assert.equal(finding.fix?.requiresReview, true);
  assert.match(finding.fix?.changes[0].after ?? '', /export \{ keep \}/);
  bulkFix(directory);
  assert.equal(fs.readFileSync(filename, 'utf8'), original);
  const applied = run(directory, cli, 'maint', '.', '--fix', '--only', finding.id, '--json');
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(fs.readFileSync(filename, 'utf8'), /export \{ keep \}/);
  assert.equal(run(directory, 'src/index.mjs').stdout, output.stdout);
  assert.ok(!unusedExports(directory).some(({ exportName }) => exportName === 'hidden'));
  const fixed = fs.readFileSync(filename);
  bulkFix(directory);
  assert.deepEqual(fs.readFileSync(filename), fixed);
});

test('named re-exports that keep a normal import alive stay manual', (context) => {
  const directory = tempProject(context, {
    'package.json': '{"name":"fixture-private-app","private":true,"type":"module"}',
    'src/index.ts': "import { keep } from './helpers.ts'; console.log(keep);",
    'src/helpers.ts': [
      "import { hidden } from './dependency.ts';",
      'type Hidden = typeof hidden;',
      'const keep: Hidden = 31;',
      'export { hidden, keep };',
    ].join('\n'),
    'src/dependency.ts': "console.log('dependency loaded'); export const hidden: number = 11;",
  });
  const [finding] = unusedExports(directory).filter(({ exportName }) => exportName === 'hidden');
  assert.ok(finding);
  assert.equal(finding.fix, undefined);
});

test('review of private type declarations preserves an adjacent runtime declaration', (context) => {
  const directory = tempProject(context, {
    'package.json': '{"name":"fixture-private-type-app","private":true,"type":"module"}',
    'tsconfig.json':
      '{"compilerOptions":{"module":"NodeNext","strict":true,"noEmit":true,"allowImportingTsExtensions":true}}',
    'src/index.ts': "import { run } from './helpers.ts'; console.log(run());",
    'src/helpers.ts': [
      'export interface Payload { count: number }',
      'export type Options = { extra: number };',
      'export const left = 1, right = 2;',
      'export function run(): number {',
      '  const payload: Payload = { count: left };',
      '  const options: Options = { extra: right };',
      '  return payload.count + options.extra;',
      '}',
    ].join('\n'),
  });
  const filename = path.join(directory, 'src', 'helpers.ts');
  const before = run(directory, '--experimental-strip-types', 'src/index.ts');
  assert.equal(before.status, 0, before.stderr);
  const findings = unusedExports(directory);
  const types = findings.filter(({ exportName }) => exportName === 'Payload' || exportName === 'Options');
  assert.equal(types.length, 2);
  assert.ok(types.every((finding) => finding.id && finding.fix?.requiresReview));
  assert.ok(
    findings.filter(({ exportName }) => exportName === 'left' || exportName === 'right').every(({ fix }) => !fix),
  );
  const result = run(directory, cli, 'maint', '.', '--fix', '--only', types.map(({ id }) => id).join(','), '--json');
  assert.equal(result.status, 0, result.stderr);
  const updated = fs.readFileSync(filename, 'utf8');
  assert.doesNotMatch(updated, /^export (?:interface Payload|type Options)/m);
  assert.match(updated, /^export const left = 1, right = 2;/m);
  const after = run(directory, '--experimental-strip-types', 'src/index.ts');
  assert.equal(after.status, 0, after.stderr);
  assert.equal(after.stdout, before.stdout);
  assert.ok(!unusedExports(directory).some(({ exportName }) => exportName === 'Payload' || exportName === 'Options'));
  const fixed = fs.readFileSync(filename);
  bulkFix(directory);
  assert.deepEqual(fs.readFileSync(filename), fixed);
});
