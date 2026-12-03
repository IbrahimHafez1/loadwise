import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import ts from 'typescript';
import { checkStrayConsole } from '../../../lib/maintainability/quality/stray-console.js';
import { tempProject } from '../../shared/temp-project.js';

function reported(context: TestContext, body: string[], scripts: Record<string, string> = {}): (number | undefined)[] {
  const filename = 'src/report.ts';
  const text = ["import http from 'node:http';", ...body].join('\n');
  const root = tempProject(context, { 'package.json': JSON.stringify({ scripts }), [filename]: text });
  const source = ts.createSourceFile(path.join(root, filename), text, ts.ScriptTarget.Latest, true);
  return checkStrayConsole(source, filename, {}).map((finding) => {
    assert.equal(finding.ruleId, 'stray-console');
    return finding.line;
  });
}

test('operator entries keep production handlers and helper escapes reportable', (context) => {
  const body = [
    "function progress() { console.log('pack'); }",
    'progress();',
    "export function handler() { console.log('handled'); }",
  ];
  const copyScript = { 'copy-assets': 'ts-node -r tsconfig-paths/register src/report.ts' };
  assert.deepEqual(reported(context, body.slice(0, 2), copyScript), []);
  assert.deepEqual(reported(context, body, copyScript), [2, 4]);
  assert.deepEqual(reported(context, [...body, 'export { progress };'], { build: 'tsx src/report.ts' }), [2, 4]);
  assert.deepEqual(
    reported(context, body.slice(0, 2), {
      build: 'tsx src/report.ts',
      start: 'node --enable-source-maps ./src/report.ts --serve',
    }),
    [2],
  );
  assert.deepEqual(
    reported(context, body.slice(0, 2), {
      build: 'tsx src/report.ts',
      start: 'node tasks/report.ts',
    }),
    [],
  );
  assert.deepEqual(reported(context, body, { build: 'node ../outside/report.ts' }), [2, 4]);
});

test('an explicit Oxlint no-console waiver covers exactly the next physical line', (context) => {
  const body = [
    'export function handler() {',
    '  // oxlint-disable-next-line no-alert, no-console -- tests report the original error',
    "  console.error('test'); console.warn('same waived line');",
    "  console.error('production');",
    '  // oxlint-disable-next-line no-console no-debugger',
    "  console.log('space-separated');",
    '  // oxlint-disable-next-line no-console - intentional',
    "  console.log('single-hyphen description');",
    '  // oxlint-disable-next-line no-debugger',
    "  console.log('debugger-only');",
    '  // oxlint-disable-next-line no-alert -- no-console',
    "  console.log('unrelated directive');",
    '  // oxlint-disable-next-line no-console',
    '',
    "  console.log('separated');",
    '  const example = `',
    '// oxlint-disable-next-line no-console',
    "`; console.warn('inside a string');",
    '}',
  ];
  assert.deepEqual(reported(context, body), [5, 11, 13, 16, 19]);
});

test('an Oxlint no-console waiver also covers a method declaration on the next line', (context) => {
  const body = [
    'export const handler = {',
    '  // oxlint-disable-next-line no-console',
    "  handle() { console.log('expected'); },",
    "  audit() { console.log('report this'); },",
    '};',
  ];
  assert.deepEqual(reported(context, body), [5]);
});

test('build-only Vite hooks and their private helpers exclude packaging calls only', (context) => {
  const body = [
    "import type { Plugin as BundlerPlugin } from 'vite';",
    "const progress = () => console.warn('progress');",
    'export function assets(): BundlerPlugin {',
    "  return { name:'copy',apply:'build',",
    "    writeBundle() { progress(); console.log('done'); }",
    '  };',
    '}',
    "export function handler() { console.log('handled'); }",
  ];
  assert.deepEqual(reported(context, body), [9]);
  assert.deepEqual(reported(context, [...body, 'export const dispatch = progress;']), [3, 9]);
  assert.deepEqual(
    reported(
      context,
      body.map((line) => line.replace("'vite'", "'other-package'")),
    ),
    [3, 6, 9],
  );
  assert.deepEqual(
    reported(
      context,
      body.map((line) => line.replace("apply:'build'", "apply:'serve'")),
    ),
    [3, 6, 9],
  );
  assert.deepEqual(
    reported(
      context,
      body.map((line) => line.replace('assets()', 'assets<BundlerPlugin>()')),
    ),
    [3, 6, 9],
  );
});
