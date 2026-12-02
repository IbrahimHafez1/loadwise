import assert from 'node:assert/strict';
import test from 'node:test';
import { lintBothWays, stubs } from './helpers.js';

function contextualLines(source: string[], ruleId: string, files: Record<string, string> = {}): (number | undefined)[] {
  const { typed, untyped } = lintBothWays(source.join('\n'), { ...stubs.express, ...files });
  const projectFindings = typed.filter((finding) => finding.ruleId === ruleId);
  assert.ok(projectFindings.every((finding) => finding.contextualReason && !finding.fix));
  assert.deepEqual(
    projectFindings.map(({ line, column }) => [line, column]),
    untyped.filter((finding) => finding.ruleId === ruleId).map(({ line, column }) => [line, column]),
  );
  return projectFindings.map(({ line }) => line);
}

test('an execa import is resolved before reporting executable selection', () => {
  const source = [
    "import express from 'express';",
    "import { execa as run } from 'execa';",
    'const app = express();',
    "app.get('/preview', (req, res) => {",
    '  run(req.query.program, []);',
    "  run('approved-preview', [req.query.label]);",
    '  run(req.query.program, [], { shell: true });',
    '});',
  ];
  assert.deepEqual(contextualLines(source, 'request-selected-executable'), [5]);
});

test('request-selected executables are distinct from fixed programs, maps and shell commands', () => {
  const source = [
    "import express from 'express';",
    "import { exec, execFile as launch } from 'node:child_process';",
    "import * as child from 'node:child_process';",
    'const app = express();',
    "const approved = Object.freeze({ table: 'inert-table', graph: 'inert-graph' } as const);",
    'declare const config: { program: string };',
    "app.get('/preview', (req, res) => {",
    '  launch(req.query.program, []);',
    '  child.spawn(req.query.preview, [], { shell: false });',
    "  launch('inert-renderer', [req.query.title]);",
    '  launch(approved[req.query.format as keyof typeof approved], []);',
    "  launch(req.query.format === 'table' ? 'inert-table' : 'inert-graph', []);",
    '  launch(config.program, []);',
    '  child.spawn(req.query.command, [], { shell: true });',
    '  exec(req.query.command);',
    '  const unrelated = { spawn(_filename: string) {} };',
    '  unrelated.spawn(req.query.program);',
    '});',
  ];
  assert.deepEqual(contextualLines(source, 'request-selected-executable'), [8, 9]);
});

test('only the Node util wrapper preserves a child process binding', () => {
  const source = [
    "import express from 'express';",
    "import { execFile } from 'node:child_process';",
    "import { promisify as nodePromisify } from 'node:util';",
    "import { promisify as fakePromisify } from './inert';",
    'const app = express();',
    'const launch = nodePromisify(execFile);',
    'const preview = fakePromisify(execFile);',
    "app.get('/preview', (req, res) => {",
    '  launch(req.query.program, []);',
    '  preview(req.query.program, []);',
    '});',
  ];
  assert.deepEqual(
    contextualLines(source, 'request-selected-executable', {
      'inert.ts':
        'export function promisify(_callback: unknown) { return (..._options: unknown[]) => Promise.resolve(); }',
    }),
    [9],
  );
});
