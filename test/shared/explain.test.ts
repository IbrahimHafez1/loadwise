import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { explainRule } from '../../lib/shared/explain.js';
import { registeredRuleIds } from '../../lib/shared/reporting/pillars.js';
import { packageManifest } from '../../lib/shared/package-root.js';
import { exampleFor as performanceExample } from '../../lib/editor/performance-examples.js';
import { exampleFor as reliabilityExample } from '../../lib/editor/reliability-examples.js';
import { exampleFor as securityExample } from '../../lib/editor/security-examples.js';

const cli = path.resolve(import.meta.dirname, '../../bin/loadwise.js');
const run = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('every registered rule has an offline explanation and default impact', () => {
  for (const ruleId of registeredRuleIds()) {
    const [title, description] = explainRule(ruleId).split('\n');
    assert.ok(title.startsWith(ruleId + ' ('), ruleId);
    assert.match(title, /default impact (low|medium|high|critical)\)$/);
    assert.ok(description.trim(), ruleId);
  }
  assert.match(explainRule('python-copy-growing-list'), /append/);
});

test('CLI explains a rule, identifies an unknown rule and prints the installed version', () => {
  const example = run('explain', 'array-repeated-membership');
  assert.equal(example.status, 0, example.stderr);
  assert.match(example.stdout, /new Set/);
  for (const args of [[], ['unknown-rule'], ['constructor'], ['one', 'two']]) {
    const invalid = run('explain', ...args);
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /Usage:|Unknown rule/);
  }
  const version = run('--version');
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), packageManifest.version);
});

test('polyglot examples are shared by editor hovers and explain in the finding language', () => {
  for (const [rule, language, getExample, illustration] of [
    ['go-string-concat-in-loop', 'go', performanceExample, /strings.Builder/],
    ['python-bare-except', 'python', reliabilityExample, /except ValueError:/],
    ['csharp-ef-from-sql-raw', 'csharp', securityExample, /FromSqlInterpolated/],
  ] as const) {
    const example = getExample(rule, language, '');
    assert.equal(example?.language, language);
    assert.match(example.code, illustration);
    assert.match(explainRule(rule), illustration);
    assert.equal(getExample(rule, 'typescript', ''), undefined);
  }
  assert.match(explainRule('csharp-ef-from-sql-raw'), /Review before changing/);
});

test('explain renders the HTML example for accessibility rules', () => {
  const output = run('explain', 'a11y-img-missing-alt');
  assert.equal(output.status, 0);
  assert.match(output.stdout, /Example change[\s\S]*<img[^>]+alt=/);
  assert.match(output.stdout, /image submit button.*action/);
  const button = run('explain', 'a11y-button-missing-type');
  assert.equal(button.status, 0);
  assert.match(button.stdout, /Example change[\s\S]*<button type="button" onclick="save\(\)">/);
});
