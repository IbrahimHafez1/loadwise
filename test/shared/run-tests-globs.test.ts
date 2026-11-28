import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { testFiles } from '../../scripts/run-tests.js';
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
