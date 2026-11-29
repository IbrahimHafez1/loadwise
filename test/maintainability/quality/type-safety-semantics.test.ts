import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { checkTypeSafetyHygiene } from '../../../lib/maintainability/quality/type-safety-hygiene.js';

function focusedLines(source: string, file = 'src/a.test.ts'): (number | undefined)[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  return checkTypeSafetyHygiene(sourceFile, file)
    .filter((finding) => finding.ruleId === 'focused-test-committed')
    .map((finding) => finding.line);
}

test('focused-test-committed sees through parentheses and assertions around the runner', () => {
  const source = [
    "(it).only('a', () => {});",
    "(test as any).only('b', () => {});",
    "(test.concurrent).only('c', () => {});",
    "(it.each(cases)).only('d', () => {});",
    "it!.only('e', () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [1, 2, 3, 4, 5]);
});

test('focused-test-committed leaves a parenthesized non-runner alone', () => {
  const source = ['(cache).only(1);', '(store.test).only(2);', '(store as any).only(3);'].join('\n');
  assert.deepEqual(focusedLines(source), []);
});

test('focused-test-committed reads bracket runner modifiers and each', () => {
  const source = [
    "test['concurrent'].only('a', () => {});",
    "test['describe']['serial'].only('b', () => {});",
    "it['each'](cases).only('c', () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [1, 2, 3]);
});

test('focused-test-committed ignores bracket modifiers on other receivers or with other names', () => {
  const source = [
    "cache['concurrent'].only(1);",
    "store['each'](cases).only(2);",
    "it['skip'].only('c', () => {});",
    "it[modifier].only('d', () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), []);
});

test('focused-test-committed reads a parenthesized or asserted computed only key', () => {
  const source = ["it[('only')]('a', () => {});", "describe['only' as const]('b', () => {});"].join('\n');
  assert.deepEqual(focusedLines(source), [1, 2]);
});

test('focused-test-committed ignores other and dynamic computed keys', () => {
  const source = ["it[('skip')]('a', () => {});", "it[name]('b', () => {});", "it[('only')];"].join('\n');
  assert.deepEqual(focusedLines(source), []);
});

test('focused-test-committed keeps template keys, tagged invocations and optional chains', () => {
  const source = [
    "it[`only`]('a', () => {});",
    'describe.only`b`;',
    "it?.only('c', () => {});",
    "describe.only['each']`x`('d', () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [1, 2, 3, 4]);
});

test('focused-test-committed keeps import aliasing to runner exports only', () => {
  const source = [
    "import { it as check, helper as unit } from 'vitest';",
    "check.only('a', () => {});",
    "unit.only('b', () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [2]);
});

test('focused-test-committed does not match runner names inside longer identifiers', () => {
  const source = ["latest.only('a');", "contest.only('b');", "itinerary.only('c');", "fitness('d', () => {});"].join(
    '\n',
  );
  assert.deepEqual(focusedLines(source), []);
});

test('double-type-assertion keeps reading the inner assertion through parentheses only', () => {
  const sourceFile = (source: string) => ts.createSourceFile('src/a.ts', source, ts.ScriptTarget.Latest, true);
  const lines = (source: string) =>
    checkTypeSafetyHygiene(sourceFile(source), 'src/a.ts')
      .filter((finding) => finding.ruleId === 'double-type-assertion')
      .map((finding) => finding.line);
  assert.deepEqual(lines('const a = ((value as any)) as User;\nconst b = <User>(<unknown>value);'), [1, 2]);
  assert.deepEqual(
    lines('const a = (value! as User) as Admin;\nconst b = (value as Base satisfies Base) as User;'),
    [],
  );
});

test('focused-test-committed reads the effective only option on known runners', () => {
  const source = [
    "import { test as nodeTest } from 'node:test';",
    "nodeTest('a', { only: true }, () => {});",
    "test('b', { ...options, ['only']: (true as const) }, () => {});",
    "test('c', { only: false, ...{ only: true } }, () => {});",
    "test('d', { only: true, ...options }, () => {});",
    "test('e', { only: true, only: false }, () => {});",
    "test('f', { only: true, [name]: false }, () => {});",
    "cache('g', { only: true }, () => {});",
    "test('h', { only: enabled }, () => {});",
    "test.only('i', { only: true }, () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [2, 3, 4, 10]);
  assert.deepEqual(focusedLines(source, 'src/helper.ts'), []);
});

test('focused-test-committed follows wrappers around invoked members and ignores references', () => {
  const source = [
    "(it.only)('a', () => {});",
    "(it.only as typeof it)('b', () => {});",
    "(describe.only).each(rows)('c', () => {});",
    "((describe.only).each as Callable)(rows)('d', () => {});",
    '(it.only);',
    '(describe.only as typeof describe).each;',
    '((describe.only).each as Callable);',
  ].join('\n');
  assert.deepEqual(focusedLines(source), [1, 2, 3, 4]);
});

test('focused-test-committed recognizes options-first and dynamic titles for node:test imports', () => {
  const source = [
    "import nodeTest, { describe as group, test as check } from 'node:test';",
    'check({ only: true }, () => {});',
    'nodeTest(title, { only: true }, () => {});',
    'group(title, { only: true }, () => {});',
    'test({ only: true }, () => {});',
    'test(title, { only: true }, () => {});',
    'check({ only: true }, makeCallback());',
    'check({ only: true, ...options }, () => {});',
  ].join('\n');
  assert.deepEqual(focusedLines(source), [2, 3, 4, 7]);
});
