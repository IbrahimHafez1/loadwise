import assert from 'node:assert/strict';
import test from 'node:test';
import { checkTestCleanupAfterAwait } from '../../lib/reliability/test-cleanup-after-await.js';
import { withProgram } from '../performance/helpers.js';

const ruleId = 'test-cleanup-after-await';

function findings(source: string, file = 'test/suite.test.ts') {
  return withProgram(source, {}, (program, sourceFile) =>
    checkTestCleanupAfterAwait(sourceFile, file, program.getTypeChecker()),
  );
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

test('leaves protected, escaped, synchronous and unrelated cleanup alone', () => {
  const tests = [
    "test('x', async (context) => { const child = spawn('node'); context.after(() => child.kill()); await once(child.stdout, 'data'); child.kill(); });",
    "test('x', async () => { const child = spawn('node'); afterEach(() => child.kill()); await ready(); child.kill(); });",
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
  ];
  for (const source of tests) assert.deepEqual(findings(spawnImport + source), [], source);
});

test('does not run on production sources or fixtures', () => {
  const source = spawnImport + "test('x', async () => { const child = spawn('node'); await ready(); child.kill(); });";
  assert.deepEqual(findings(source, 'src/service.ts'), []);
  assert.deepEqual(findings(source, 'test/__fixtures__/suite.test.ts'), []);
});
