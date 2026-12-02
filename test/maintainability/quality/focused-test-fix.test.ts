import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { checkTypeSafetyHygiene } from '../../../lib/maintainability/quality/type-safety-hygiene.js';
import { attachSiteFixes } from '../../../lib/maintainability/cli/site-fix.js';
import { applyBulkFixes } from '../../../lib/shared/fix.js';
import { tempDirectory, tempProject } from '../../shared/temp-project.js';

test('removing proven only modifiers allows other Node tests to execute', (context) => {
  const root = tempDirectory(context, 'loadwise-only-fix-');
  const name = 'suite.test.cjs';
  const filename = path.join(root, name);
  const source = [
    "const { test, describe } = require('node:test');",
    "test.only('selected test', () => {});",
    "test('ordinary test', () => {});",
    "describe.only('selected suite', () => { test('nested test', () => {}); });",
    "test.skip('skipped test', () => { throw new Error('must remain skipped'); });",
    'const custom = { only() {} }; custom.only();',
    '',
  ].join('\n');
  fs.writeFileSync(filename, source);
  const focusFindings = (text: string) =>
    checkTypeSafetyHygiene(ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true), name).filter(
      ({ ruleId }) => ruleId === 'focused-test-committed',
    );
  const findings = focusFindings(source);
  attachSiteFixes(findings, root, { comments: false });
  assert.equal(findings.length, 2);
  assert.ok(findings.every(({ fix }) => fix));
  const preview = applyBulkFixes(findings, root, { verifyTypes: false, dryRun: true });
  assert.equal(preview.applied.length, 2);
  assert.equal(preview.changedFiles, 1);
  assert.equal(fs.readFileSync(filename, 'utf8'), source);
  const result = applyBulkFixes(findings, root, { verifyTypes: false });
  assert.equal(result.applied.length, 2);

  const after = fs.readFileSync(filename, 'utf8');
  assert.equal(after, preview.updates[0]?.after);
  const rescanned = focusFindings(after);
  assert.deepEqual(rescanned, []);
  assert.equal(applyBulkFixes(rescanned, root, { verifyTypes: false }).changedFiles, 0);
  assert.deepEqual(fs.readFileSync(filename), Buffer.from(after));
  assert.match(after, /test.skip\('skipped test'/);
  assert.match(after, /custom.only\(\)/);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ['--test', '--test-reporter', 'tap', filename], { encoding: 'utf8', env });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.match(run.stdout, /ok \d+ - ordinary test/);
  assert.match(run.stdout, /ok \d+ - nested test/);
  assert.match(run.stdout, /skipped test # SKIP/);
});

test('only the direct modifier on a proven Vitest registration receives an edit', (context) => {
  const name = 'suite.test.ts';
  const source = [
    "import { test as vitestTest } from 'vitest';",
    "vitestTest.only('direct', () => {});",
    "vitestTest['only']('computed', () => {});",
    "vitestTest.only.each([1])('chained', () => {});",
  ].join('\n');
  const root = tempProject(context, { [name]: source });
  const parsed = ts.createSourceFile(path.join(root, name), source, ts.ScriptTarget.Latest, true);
  const findings = checkTypeSafetyHygiene(parsed, name).filter(({ ruleId }) => ruleId === 'focused-test-committed');
  attachSiteFixes(findings, root, { comments: false });
  assert.deepEqual(
    findings.map(({ line, fix }) => [line, Boolean(fix)]),
    [
      [2, true],
      [3, false],
      [4, false],
    ],
  );
});

for (const mutation of [
  "test.only = () => 'stub';",
  "it.only = () => 'stub';",
  "const alias = it; alias.only = () => 'stub';",
  "test['only'] = () => 'stub';",
  "test.describe = () => 'replacement';",
  'delete test.only;',
  "Object.defineProperty(test, 'only', { value: () => 'stub' });",
  "const alias = test; alias.only = () => 'stub';",
  "const alias = test; const copy = alias; copy['only'] = () => 'stub';",
  "let alias = test; alias.only = () => 'stub';",
  "function configure(runner) { runner.only = () => 'stub'; } configure(test);",
  "const holder = { test }; holder.test.only = () => 'stub';",
  "const holder = { runner: test }; holder.runner.only = () => 'stub';",
  "const holder = {}; holder.runner = test; holder.runner.only = () => 'stub';",
]) {
  test(`overwritten Node registration modifiers remain manual after ${mutation}`, (context) => {
    const name = 'custom-runner.test.cjs';
    const source = [
      "const { test, it, describe } = require('node:test');",
      mutation,
      "test.only('custom', () => {});",
      "describe.only('unchanged runner', () => {});",
    ].join('\n');
    const root = tempProject(context, { [name]: source });
    const parsed = ts.createSourceFile(path.join(root, name), source, ts.ScriptTarget.Latest, true);
    const findings = checkTypeSafetyHygiene(parsed, name).filter(({ ruleId }) => ruleId === 'focused-test-committed');
    attachSiteFixes(findings, root, { comments: false });
    assert.deepEqual(
      findings.map(({ line, fix }) => [line, Boolean(fix)]),
      [
        [3, false],
        [4, true],
      ],
    );
    const customFinding = findings.filter(({ line }) => line === 3);
    assert.equal(applyBulkFixes(customFinding, root, { verifyTypes: false }).changedFiles, 0);
    assert.equal(fs.readFileSync(path.join(root, name), 'utf8'), source);
  });
}

for (const mutation of [
  "test.describe.only = () => 'stub';",
  "test['suite']['only'] = () => 'stub';",
  "const alias = test.describe; alias.only = () => 'stub';",
]) {
  test(`a selected Node suite runner keeps its finding manual after ${mutation}`, (context) => {
    const name = 'custom-suite-runner.test.cjs';
    const source = [
      "const { test, describe, suite } = require('node:test');",
      mutation,
      "describe.only('custom suite', () => {});",
      "suite.only('same suite runner', () => {});",
      "test.only('unchanged test runner', () => {});",
    ].join('\n');
    const root = tempProject(context, { [name]: source });
    const parsed = ts.createSourceFile(path.join(root, name), source, ts.ScriptTarget.Latest, true);
    const findings = checkTypeSafetyHygiene(parsed, name).filter(({ ruleId }) => ruleId === 'focused-test-committed');
    attachSiteFixes(findings, root, { comments: false });
    assert.deepEqual(
      findings.map(({ line, fix }) => [line, Boolean(fix)]),
      [
        [3, false],
        [4, false],
        [5, true],
      ],
    );
  });
}

test('harmless aliases and writes to shadowed aliases preserve the focused-test edit', (context) => {
  const name = 'alias-control.test.cjs';
  const source = [
    "const { test } = require('node:test');",
    'const alias = test;',
    "alias('ordinary', () => {});",
    '{ const alias = {}; alias.only = () => {}; }',
    "test.only('focused', () => {});",
  ].join('\n');
  const root = tempProject(context, { [name]: source });
  const parsed = ts.createSourceFile(path.join(root, name), source, ts.ScriptTarget.Latest, true);
  const findings = checkTypeSafetyHygiene(parsed, name).filter(({ ruleId }) => ruleId === 'focused-test-committed');
  attachSiteFixes(findings, root, { comments: false });
  assert.deepEqual(
    findings.map(({ line, fix }) => [line, Boolean(fix)]),
    [[5, true]],
  );
});

for (const escape of ['export const runner = test;', 'const runner = test; export { runner as sharedRunner };']) {
  test(`a published Node alias keeps the focused-test finding manual after ${escape}`, (context) => {
    const name = 'exported-runner.test.mjs';
    const source = [
      "import { test, describe } from 'node:test';",
      escape,
      "test.only('shared runner', () => {});",
      "describe.only('unshared runner', () => {});",
    ].join('\n');
    const root = tempProject(context, { [name]: source });
    const parsed = ts.createSourceFile(path.join(root, name), source, ts.ScriptTarget.Latest, true);
    const findings = checkTypeSafetyHygiene(parsed, name).filter(({ ruleId }) => ruleId === 'focused-test-committed');
    attachSiteFixes(findings, root, { comments: false });
    assert.deepEqual(
      findings.map(({ line, fix }) => [line, Boolean(fix)]),
      [
        [3, false],
        [4, true],
      ],
    );
  });
}

test('focus in registration options prevents an incomplete modifier edit', (context) => {
  const name = 'focus-options.test.cjs';
  const source = [
    "const { test } = require('node:test');",
    'const options = { only: true };',
    "test.only('both', { only: true }, () => {});",
    "test.only('spread', { ...options }, () => {});",
    "test.only('opaque', options, () => {});",
    "test.only('false', { only: false }, () => {});",
    "test.only('unrelated', { timeout: 50 }, () => {});",
  ].join('\n');
  const root = tempProject(context, { [name]: source });
  const parsed = ts.createSourceFile(path.join(root, name), source, ts.ScriptTarget.Latest, true);
  const findings = checkTypeSafetyHygiene(parsed, name).filter(({ ruleId }) => ruleId === 'focused-test-committed');
  attachSiteFixes(findings, root, { comments: false });
  assert.deepEqual(
    findings.map(({ line, fix }) => [line, Boolean(fix)]),
    [
      [3, false],
      [4, false],
      [5, false],
      [6, true],
      [7, true],
    ],
  );
});
