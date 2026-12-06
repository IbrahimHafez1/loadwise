import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { packageRoot } from '../../lib/shared/package-root.js';

// Elapsed wall-clock time compared with a fixed number fails whenever a shared CI runner is busy, as several such
// budgets did on main. A speed test compares two input sizes with assertLinearTime (test/shared/linear-time.ts), which
// scripts/run-tests.ts also runs apart from the parallel suites.
const allowedBudgets = new Map([
  [
    'test/performance/schema-prisma.test.ts',
    'The 500 ms budget is about 100 times the parse time, and it guards the absolute cost of a large schema, which a ' +
      'growth ratio does not measure.',
  ],
]);

const thisFile = 'test/shared/timing-budgets.test.ts';
// Folders the tsconfig excludes hold fixture sources, not test code.
const skippedFolders = new Set(['node_modules', 'test/performance/fixtures', 'test/performance/integration/orms']);

const clock = String.raw`(?:performance\.now|Date\.now|process\.hrtime\.bigint)\(\)`;
// The optional parenthesis covers a subtraction wrapped before the comparison: `(Date.now() - started) < 50`.
const elapsedComparison = new RegExp(String.raw`${clock}\s*-\s*[\w$.]+\s*(?:\)\s*)?[<>]`);
const elapsedVariable = new RegExp(String.raw`\b(?:const|let|var)\s+([\w$]+)\s*=\s*${clock}\s*-\s*[\w$.]+`, 'g');

/** Identifiers contain only word characters and `$`, so `$` is the one character to escape. */
function identifierPattern(name: string): string {
  return name.replaceAll('$', () => String.raw`\$`);
}

/** True when the source compares an elapsed time, inline or through a variable, with a bound on either side. */
function hasWallClockBudget(source: string): boolean {
  if (elapsedComparison.test(source)) return true;
  // The lookbehind skips an arrow function returning the value, as in `() => took`.
  return Array.from(source.matchAll(elapsedVariable), ([, name]) => identifierPattern(name)).some((name) =>
    new RegExp(String.raw`(?<![\w$.])${name}\s*[<>]|(?<![=<>])[<>]=?\s*${name}(?![\w$])`).test(source),
  );
}

function testSources(folder: string): string[] {
  const sources: string[] = [];
  for (const entry of fs.readdirSync(path.join(packageRoot, folder), { withFileTypes: true })) {
    const relative = `${folder}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!skippedFolders.has(entry.name) && !skippedFolders.has(relative)) sources.push(...testSources(relative));
    } else if (entry.name.endsWith('.ts') && relative !== thisFile) sources.push(relative);
  }
  return sources;
}

test('the budget detector finds inline and named elapsed-time bounds', () => {
  assert.equal(hasWallClockBudget('assert.ok(performance.now() - started < 1000);'), true);
  assert.equal(hasWallClockBudget('assert.ok(Date.now() - t <= 50);'), true);
  assert.equal(hasWallClockBudget('assert.ok((performance.now() - started) < 1000);'), true);
  assert.equal(hasWallClockBudget('const took = performance.now() - started;\nassert.ok(took < budget);'), true);
  assert.equal(hasWallClockBudget('const $took = Date.now() - started;\nassert.ok(limit > $took);'), true);
  assert.equal(hasWallClockBudget('let took = Date.now() - started;\nif (took > 500) assert.fail();'), true);
  assert.equal(hasWallClockBudget('const took = process.hrtime.bigint() - started;\nassert.ok(5n >= took);'), true);
  assert.equal(hasWallClockBudget('const took = performance.now() - started;\nconsole.log(took.toFixed(1));'), false);
  assert.equal(hasWallClockBudget('const took = Date.now() - started;\nreport(() => took);'), false);
  assert.equal(hasWallClockBudget('if (Date.now() > deadline) throw new Error();'), false);
  assert.equal(hasWallClockBudget('await delay(Math.max(2000, Date.now() - started + 1000));'), false);
});

test('tests assert growth instead of a fixed wall-clock budget', () => {
  const sources = testSources('test');
  assert.ok(sources.length > 0);
  const withBudget = sources.filter((source) =>
    hasWallClockBudget(fs.readFileSync(path.join(packageRoot, source), 'utf8')),
  );
  assert.deepEqual(
    withBudget.filter((source) => !allowedBudgets.has(source)),
    [],
    'Use assertLinearTime from test/shared/linear-time.ts instead of comparing elapsed time with a fixed number.',
  );
  assert.deepEqual(
    [...allowedBudgets.keys()].filter((source) => !withBudget.includes(source)),
    [],
    'Remove allowlist entries that no longer have a budget.',
  );
});
