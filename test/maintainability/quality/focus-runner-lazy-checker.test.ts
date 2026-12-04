// Its own file, so no earlier test in the process has built an isolated program and loaded its library files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { checkTypeSafetyHygiene } from '../../../lib/maintainability/quality/type-safety-hygiene.js';

function focusedLines(file: string, source: string): (number | undefined)[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  return checkTypeSafetyHygiene(sourceFile, file)
    .filter((finding) => finding.ruleId === 'focused-test-committed')
    .map((finding) => finding.line);
}

test('.only on an unknown receiver does not build a type checker', (context) => {
  const libraryReads: string[] = [];
  const existsSync = fs.existsSync;
  context.mock.method(fs, 'existsSync', (file: fs.PathLike) => {
    if (path.basename(String(file)).startsWith('lib.')) libraryReads.push(String(file));
    return existsSync(file);
  });

  const unknownReceivers = ['cases.only(1);', 'schema.only("a");', "suite.context.only('x', () => {});"].join('\n');
  assert.deepEqual(focusedLines('src/a.test.ts', unknownReceivers), []);
  assert.deepEqual(libraryReads, []);

  // A binding from vitest still needs the checker, and the probe sees it being built.
  const vitestBench = "import { bench as measure } from 'vitest';\nmeasure.only('parse', () => {});";
  assert.deepEqual(focusedLines('src/a.bench.ts', vitestBench), [2]);
  assert.ok(libraryReads.length > 0);
});
