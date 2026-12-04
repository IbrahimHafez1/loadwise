import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { createSharedLibs } from '../../lib/performance/shared-libs.js';

test('sharedLibs reuses documents for identical settings and evicts LRU buckets beyond two keys', () => {
  const libs = createSharedLibs(ts.JSDocParsingMode.ParseNone);
  const snapshot = ts.ScriptSnapshot.fromString('export declare const x: number;');
  const file = '/virtual/node_modules/pkg/index.d.ts';
  const es2015: ts.CompilerOptions = { target: ts.ScriptTarget.ES2015 };
  const es2016: ts.CompilerOptions = { target: ts.ScriptTarget.ES2016 };
  const es2017: ts.CompilerOptions = { target: ts.ScriptTarget.ES2017 };

  const first = libs.acquire(file, es2015, snapshot, ts.ScriptTarget.ES2015);
  assert.equal(libs.acquire(file, es2015, snapshot, ts.ScriptTarget.ES2015), first);

  libs.acquire(file, es2016, snapshot, ts.ScriptTarget.ES2016);
  libs.acquire(file, es2017, snapshot, ts.ScriptTarget.ES2017);

  // es2015 was the LRU bucket when es2017 was acquired, so re-acquiring es2015 creates a fresh SourceFile.
  const reacquired = libs.acquire(file, es2015, snapshot, ts.ScriptTarget.ES2015);
  assert.notEqual(reacquired, first);
});
