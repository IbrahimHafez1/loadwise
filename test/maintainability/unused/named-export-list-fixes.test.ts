import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { tempProject } from '../../shared/temp-project.js';
import type { Finding } from '../../../lib/shared/types.js';

const cli = path.resolve(import.meta.dirname, '../../../bin/loadwise.js');

function run(directory: string, ...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: 'utf8', windowsHide: true });
}

function unusedExportIds(directory: string, names: readonly string[]): string[] {
  const scan = run(directory, 'maint', '.', '--json');
  assert.ok(scan.stdout, scan.stderr);
  const report: { findings: Finding[] } = JSON.parse(scan.stdout);
  return names.map((name) => {
    const finding = report.findings.find(({ ruleId, exportName }) => ruleId === 'unused-export' && exportName === name);
    assert.ok(finding?.id, name);
    assert.ok(finding.fix, name);
    return finding.id;
  });
}

function project(context: TestContext, exportLine: string, used: string): string {
  return tempProject(context, {
    'package.json': '{"name":"fixture-private-app","private":true,"type":"module"}',
    'src/index.mjs': `import { ${used} } from './helpers.mjs'; console.log(${used});`,
    'src/helpers.mjs': [
      'const first = 1;',
      'const second = 2;',
      'const keep = 3;',
      exportLine,
      'console.log(first + second);',
    ].join('\n'),
  });
}

test('two unused names from one export list apply together in one run', (context) => {
  for (const [exportLine, expected] of [
    ['export { first, second, keep };', 'export { keep };'],
    ['export { keep, first, second };', 'export { keep };'],
    ['export { first, keep, second };', 'export { keep };'],
  ]) {
    const directory = project(context, exportLine, 'keep');
    const ids = unusedExportIds(directory, ['first', 'second']);
    const result = run(directory, 'maint', '.', '--fix', '--only', ids.join(','), '--json');
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const report: { applied: string[]; failed: unknown[] } = JSON.parse(result.stdout);
    assert.deepEqual(report.failed, [], exportLine);
    const helpers = fs.readFileSync(path.join(directory, 'src', 'helpers.mjs'), 'utf8');
    assert.equal(helpers.split('\n')[3], expected, exportLine);
  }
});
