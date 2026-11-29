import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { analyzeFile } from '../../lib/reliability/analyze.js';
import { withProgram } from '../performance/helpers.js';

const ruleId = 'test-cleanup-after-await';

function findings(source: string, file = 'test/suite.test.ts') {
  return withProgram('', { [file]: source }, (program, main) => {
    const sourcePath = path.join(path.dirname(main.fileName), file);
    const sourceFile = program
      .getSourceFiles?.()
      .find((candidate) => path.normalize(candidate.fileName) === sourcePath);
    assert.ok(sourceFile);
    return analyzeFile(program, sourceFile).filter((finding) => finding.ruleId === ruleId);
  });
}

const spawnImport = "import { spawn } from 'node:child_process';\n";

test('reports cleanup reached only after an await in the test', () => {
  const tests = [
    spawnImport +
      "test('x', async () => { const child = spawn('node'); await once(child.stdout, 'data'); child.kill(); });",
    "it('x', async () => { const server = app.listen(0); await fetch('/'); server.close(); });",
    "import http from 'node:http'; it('x', async () => { const server = http.createServer().listen(0); await fetch('/'); server.close(); });",
    "import { Worker as Runner } from 'node:worker_threads'; it('x', async () => { const worker = new Runner('worker.js'); await ready(); await worker.terminate(); });",
    "const { watch } = require('node:fs'); it('x', async () => { const watcher = watch('x'); await ready(); watcher.close(); });",
    "import chokidar from 'chokidar'; it('x', async () => { const watcher = chokidar.watch('x'); await ready(); await watcher.close(); });",
    "it('x', async () => { const timer = setInterval(() => {}, 10); await ready(); clearInterval(timer); });",
    spawnImport +
      "test('x', async (t) => { const child = spawn('node'); await ready(); t.after(() => child.kill()); });",
    spawnImport +
      "test('x', async ({ onTestFinished }) => { const child = spawn('node'); await ready(); onTestFinished(() => child.kill()); });",
    spawnImport +
      "test('x', async () => { const child = spawn('node'); const stop = () => child.kill(); await ready(); child.kill(); });",
    spawnImport +
      "test('x', async () => { const child = spawn('node'); await ready(); cleanups.push(() => child.kill()); child.kill(); });",
    spawnImport +
      "test('x', async () => { const child = spawn('node'); const guard = { stop() { child.kill(); } }; await ready(); child.kill(); });",
    spawnImport +
      "test('x', async () => { const child = spawn('node'); (() => child.kill()); await ready(); child.kill(); });",
    spawnImport +
      "test('x', async () => { const child = spawn('node'); try {} finally { await ready(); child.kill(); } });",
    spawnImport +
      "import { test as nodeTest } from 'node:test'; nodeTest['only']('x', async () => { const child = spawn('node'); await ready(); child.kill(); });",
  ];
  for (const source of tests)
    assert.deepEqual(
      findings(source).map((finding) => finding.ruleId),
      [ruleId],
      source,
    );
});

test('does not treat event, timer or suite-level registrations as teardown', () => {
  const registrations = [
    "child.on('error', () => child.kill());",
    "child.stdout.on('data', () => child.kill());",
    "child.once('exit', () => child.kill());",
    "process.addListener('SIGINT', () => child.kill());",
    "signal.addEventListener('abort', () => child.kill());",
    'setTimeout(() => child.kill(), 5000);',
    'setInterval(() => child.kill(), 5000);',
    'afterAll(() => child.kill());',
    "await new Promise((resolve) => { emitter.on('data', () => { child.kill(); resolve(); }); });",
  ];
  for (const registration of registrations) {
    const source =
      spawnImport +
      `test('x', async () => { const child = spawn('node'); ${registration} await ready(); child.kill(); });`;
    assert.equal(findings(source).length, 1, source);
  }
});

test('leaves protected, escaped, synchronous and unrelated cleanup alone', () => {
  const tests = [
    "test('x', async (context) => { const child = spawn('node'); context.after(() => child.kill()); await once(child.stdout, 'data'); child.kill(); });",
    "test('x', async () => { const child = spawn('node'); afterEach(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async (context) => { const child = spawn('node'); context.onTestFinished(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async ({ onTestFinished }) => { const child = spawn('node'); onTestFinished(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async ({ onTestFinished: cleanUp }) => { const child = spawn('node'); cleanUp(() => child.kill()); await ready(); child.kill(); });",
    "import { onTestFinished } from 'vitest'; test('x', async () => { const child = spawn('node'); onTestFinished(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async () => { const child = spawn('node'); try { await ready(); } finally { child.kill(); } });",
    "test('x', async () => { const child = spawn('node'); try { await ready(); } catch { child.kill(); throw new Error('failed'); } child.kill(); });",
    "test('x', async () => { const child = spawn('node'); await helper(child); child.kill(); });",
    "test('x', async () => { const child = spawn('node'); await ready(); child.kill(); return child; });",
    "test('x', async () => { const child = spawn('node'); function late() { return async () => { await ready(); }; } child.kill(); });",
    "test('x', async () => { const child = spawn('node'); await ready(); const cleanup = () => child.kill(); });",
    "test('x', async () => { await setup(); const child = spawn('node'); child.kill(); });",
    "test('x', async () => { const child = spawn('node'); await child.kill(); });",
    "test('x', async () => { const child = spawn('node'); child.kill(); await ready(); child.kill(); });",
    "let child; afterEach(() => child.kill()); test('x', async () => { child = spawn('node'); await ready(); });",
    "test('x', async () => { function spawn() { return { kill() {} }; } const child = spawn(); await ready(); child.kill(); });",
    "function helper() { return test; } helper()('x', async () => { const child = spawn('node'); await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); using _guard = { [Symbol.dispose]() { child.kill(); } }; await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); await using _guard = { [Symbol.asyncDispose]: async () => { child.kill(); } }; await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); using stack = new DisposableStack(); stack.defer(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); t.teardown(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); registerCleanup(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); cleanups.push(() => child.kill()); await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); register({ onClose: () => child.kill() }); await ready(); child.kill(); });",
    "test('x', async (t) => { const child = spawn('node'); t.after(() => new Promise((resolve) => { child.kill(); resolve(); })); await ready(); child.kill(); });",
    "test('x', async ({ onTestFailed }) => { const child = spawn('node'); onTestFailed(() => child.kill()); await ready(); child.kill(); });",
  ];
  for (const source of tests) assert.deepEqual(findings(spawnImport + source), [], source);
});

test('runs only in test files, test directories and end-to-end sources', () => {
  const source = spawnImport + "test('x', async () => { const child = spawn('node'); await ready(); child.kill(); });";
  for (const file of ['src/service.spec.ts', 'tests/service.ts', 'cypress/service.ts']) {
    assert.equal(findings(source, file).length, 1, file);
  }
  assert.deepEqual(findings(source, 'src/service.ts'), []);
  assert.deepEqual(findings(source, 'test/test-helpers.ts'), []);
  assert.deepEqual(findings(source, 'test/__fixtures__/suite.test.ts'), []);
});
