import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import type { SourceFile } from 'typescript';
import { withSyntax } from '../../lib/performance/engine/compiler.js';
import { adaptProgram } from '../../lib/performance/engine/native-checker.js';
import { requireNative } from '../../lib/performance/engine/native-runtime.js';
import nativeSyntax from '../../lib/performance/engine/native-syntax.js';
import { checkChildProcesses } from '../../lib/reliability/child-process.js';
import { packagePath } from '../../lib/shared/package-root.js';
import { withProgram } from '../performance/helpers.js';
import { requireNativeSourceFile } from '../types/native-program.js';
import type { ProgramAdapter } from '../../lib/shared/types.js';

const native = process.env.PERF_CHECK_TEST_NATIVE === '1';
const root = packagePath('test/performance/virtual-project');

function withNativeProgram<Result>(
  source: string,
  callback: (program: ProgramAdapter, sourceFile: SourceFile) => Result,
): Result {
  const { API, ModuleKind, ModuleResolutionKind } = requireNative('typescript/sync');
  const { ScriptTarget } = requireNative('typescript/ast');
  const { createFileSystemWithLib } = requireNative('typescript/fs');
  const main = path.join(root, 'main.ts');
  const api = new API();
  try {
    const snapshot = api.createSnapshot({
      fileSystem: createFileSystemWithLib([[main, source]]),
      createPrograms: [
        {
          rootFiles: [main],
          compilerOptions: {
            target: ScriptTarget.ES2022,
            module: ModuleKind.NodeNext,
            moduleResolution: ModuleResolutionKind.NodeNext,
            strict: true,
            skipLibCheck: true,
            types: [],
            lib: ['es2022'],
          },
        },
      ],
    });
    try {
      const program = snapshot.operation.createdPrograms[0];
      try {
        const adapted = adaptProgram(program, { strict: true });
        return withSyntax(nativeSyntax, () => callback(adapted, requireNativeSourceFile(program, main)));
      } finally {
        program.dispose();
      }
    } finally {
      snapshot.dispose();
    }
  } finally {
    api.close();
  }
}

function childProcessRules(source: string): string[] {
  const check = (program: ProgramAdapter, sourceFile: SourceFile) =>
    checkChildProcesses(sourceFile, 'main.ts', program.getTypeChecker()).map(({ ruleId }) => ruleId);
  return native ? withNativeProgram(source, check) : withProgram(source, {}, check);
}

const spawnImport = "import { spawn, fork } from 'node:child_process';\n";
const flagged = ['child-process-without-error-listener'];

function assertFlagged(sources: readonly string[]): void {
  for (const source of sources) assert.deepEqual(childProcessRules(source), flagged, source);
}

function assertQuiet(sources: readonly string[]): void {
  for (const source of sources) assert.deepEqual(childProcessRules(source), [], source);
}

test('child-process-without-error-listener resolves aliased imports and every require form', () => {
  assertFlagged([
    "import { spawn as run } from 'node:child_process';\nrun('ls');",
    "import { default as cp } from 'child_process';\ncp.spawn('ls');",
    "import cp = require('child_process');\ncp.spawn('ls');",
    "var cp = require('child_process');\ncp.fork('worker.js');",
    "const cp = require('node:child_process');\ncp.spawn('ls');",
    "let { spawn: run } = require('child_process');\nrun('ls');",
    "import * as cp from 'child_process';\n(cp).spawn('ls');",
  ]);
});

test('child-process-without-error-listener resolves direct requires, bracket access and const aliases', () => {
  assertFlagged([
    "require('child_process').spawn('ls');",
    "require('node:child_process')['fork']('worker.js');",
    "import * as cp from 'child_process';\ncp['spawn']('ls');",
    "import { spawn } from 'child_process';\nconst run = spawn;\nrun('ls');",
    "import * as cp from 'child_process';\nconst { spawn } = cp;\nspawn('ls');",
    "const run = require('child_process').spawn;\nrun('ls');",
    "import * as cp from 'child_process';\nconst run = cp.spawn;\nrun('ls');",
  ]);
  assertQuiet([
    "function require(name: string) { return { spawn(command: string) {} }; }\nrequire('child_process').spawn('ls');",
    "require('cross-spawn').spawn('ls');",
    "import * as cp from 'child_process';\ndeclare const method: 'spawn';\ncp[method]('ls');",
    "import { spawn } from 'child_process';\nlet run = spawn;\nrun('ls');",
  ]);
});

test('child-process-without-error-listener reads bracket member calls and wrapped event names', () => {
  assertFlagged(
    [
      "const child = spawn('ls');\nchild['on']('close', onClose);",
      "const child = spawn('ls');\nchild['kill']();",
      "spawn('ls')['unref']();",
      "spawn('ls')['on']('close', onClose);",
      "const child = spawn('ls');\nchild.on(('close'), onClose);",
      "const child = spawn('ls');\nchild.on('close' as const, onClose);",
    ].map((source) => spawnImport + source),
  );
  assertQuiet(
    [
      "const child = spawn('ls');\nchild['on']('error', onError);",
      "const child = spawn('ls');\nchild[method]('close', onClose);",
      "spawn('ls')['on']('error', onError);",
      "spawn('ls').on('close', onClose)['once']('error', onError);",
      "const child = spawn('ls');\nchild.on('close', onClose)['on']('error', onError);",
      "const child = spawn('ls');\nchild.on(('error'), onError);",
      "const child = spawn('ls');\n(child.on)('error', onError);",
    ].map((source) => spawnImport + source),
  );
});

test('child-process-without-error-listener reads wrapped and bracket exec callbacks', () => {
  const execImport = "import { exec } from 'node:child_process';\n";
  assertFlagged(
    ["exec('ls', ({ cwd: '/' }));", "const child = exec('ls');\n(child.on)('close', onClose);"].map(
      (source) => execImport + source,
    ),
  );
  assertQuiet(
    ["exec('ls', ((error) => {}));", "exec('ls', handlers['done']);", "exec('ls', (callback));"].map(
      (source) => execImport + source,
    ),
  );
});

test('child-process-without-error-listener ignores error listeners that only a later call would add', () => {
  assertFlagged(
    [
      "const child = spawn('ls');\nfunction later() { child.on('error', onError); }",
      "const child = spawn('ls');\nconst later = () => child.on('error', onError);",
      "const child = spawn('ls');\nchild.on('spawn', () => child.on('error', onError));",
      "const child = spawn('ls');\nclass Watcher { attach() { child.on('error', onError); } }",
      "function run() { const child = fork('worker.js'); setTimeout(() => { child.on('error', onError); }); }",
      "class Deferred { constructor(run: (resolve: () => void, reject: () => void) => void) {} }\nconst child = spawn('ls');\nnew Deferred((resolve, reject) => { child.on('error', reject); });",
    ].map((source) => spawnImport + source),
  );
  assertQuiet(
    [
      "const child = spawn('ls');\n(() => { child.on('error', onError); })();",
      "const child = spawn('ls');\n(function () { child.once('error', onError); })();",
      "const child = spawn('ls');\nawait new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });",
      "const child = spawn('ls');\nconst attach = () => child.on('error', onError);\nattach();",
      "function attach() { child.on('error', onError); }\nconst child = spawn('ls');\nattach();",
      "const child = spawn('ls');\nsetImmediate(() => register(child));",
    ].map((source) => spawnImport + source),
  );
});

test('child-process-without-error-listener follows local helpers and Promise executors only when they run', () => {
  assertFlagged(
    [
      "const child = spawn('ls');\nconst attach = () => child.on('error', onError);\nfunction later() { attach(); }",
      "const child = spawn('ls');\nfunction attach() { child.on('error', onError); }\nchild.on('spawn', () => attach());",
      "class Promise { constructor(run: (resolve: () => void, reject: () => void) => void) {} }\nconst child = spawn('ls');\nnew Promise((resolve, reject) => { child.on('error', reject); });",
    ].map((source) => spawnImport + source),
  );
  assertQuiet(
    [
      "const child = spawn('ls');\nconst attach = () => child.on('error', onError);\n(() => attach())();",
      "const child = spawn('ls');\nfunction attach() { child.on('error', onError); }\nfunction start() { attach(); }\nstart();",
      "const child = spawn('ls');\nlet attach = function () { child.on('error', onError); };\nattach();",
      "const child = spawn('ls');\nawait new Promise(((resolve, reject) => { child.on('error', reject); }));",
      "const child = spawn('ls');\nclass Holder { static { child.on('error', onError); } }",
    ].map((source) => spawnImport + source),
  );
});
