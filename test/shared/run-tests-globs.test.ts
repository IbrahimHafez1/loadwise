import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { testFiles } from '../../scripts/test-files.js';
import { globExpression } from '../../lib/shared/system/glob.js';
import { packageRoot } from '../../lib/shared/package-root.js';

// Opt-in suites that `npm test` deliberately leaves out.
const notRunByTestScript = new Set([
  // Needs Docker and LOADWISE_DOCKER_TESTS=1; run by hand.
  'test/performance/integration/db/db-docker.test.ts',
]);

// Folders the tsconfig excludes hold fixture sources, not tests; fixture projects may install node_modules.
const skippedFolders = new Set(['node_modules', 'test/performance/fixtures', 'test/performance/integration/orms']);

function testSources(folder: string): string[] {
  const sources: string[] = [];
  for (const entry of fs.readdirSync(path.join(packageRoot, folder), { withFileTypes: true })) {
    const relative = `${folder}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!skippedFolders.has(entry.name) && !skippedFolders.has(relative)) sources.push(...testSources(relative));
    } else if (entry.name.endsWith('.test.ts')) sources.push(relative);
  }
  return sources;
}

const runnerGlobs = testFiles.map((glob) => ({ glob, expression: globExpression(glob) }));
const compiledTests = testSources('test').map((source) => ({
  source,
  compiled: `dist/${source.replace(/\.ts$/, '.js')}`,
}));

test('every test file is run by a runner glob unless deliberately left out', () => {
  assert.ok(compiledTests.length > 0);
  const unmatched = compiledTests
    .filter(({ compiled }) => !runnerGlobs.some(({ expression }) => expression.test(compiled)))
    .map(({ source }) => source);
  assert.deepEqual(
    unmatched.filter((source) => !notRunByTestScript.has(source)),
    [],
  );
  assert.deepEqual(
    [...notRunByTestScript].filter((source) => !unmatched.includes(source)),
    [],
  );
});

test('every runner glob matches an existing test file', () => {
  const stale = runnerGlobs
    .filter(({ expression }) => !compiledTests.some(({ compiled }) => expression.test(compiled)))
    .map(({ glob }) => glob);
  assert.deepEqual(stale, []);
});

test('the runner executes tests when invoked through a directory link', (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-test-runner-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const compiledScripts = path.join(packageRoot, 'dist', 'scripts');
  const linkedScripts = path.join(directory, 'linked-scripts');
  fs.symlinkSync(compiledScripts, linkedScripts, process.platform === 'win32' ? 'junction' : 'dir');
  const fixtureTests = path.join(directory, 'dist', 'test');
  fs.mkdirSync(path.join(fixtureTests, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(fixtureTests, 'manual-session.js'), '');
  fs.writeFileSync(
    path.join(fixtureTests, 'shared', 'runner-fixture.test.js'),
    "require('node:test')('linked runner fixture', () => {});",
  );

  const run = spawnSync(process.execPath, [path.join(linkedScripts, 'run-tests.js'), '--test-reporter=tap'], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    timeout: 10_000,
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /ok 1 - linked runner fixture/);
});
