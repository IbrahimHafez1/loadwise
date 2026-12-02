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

test('focused-test-committed recognizes Vitest bench and Mocha context bindings', () => {
  assert.deepEqual(
    focusedLines(
      [
        "import { bench as measure } from 'vitest';",
        "import * as vitest from 'vitest';",
        "measure.only('parse', () => {});",
        "vitest.bench['only']('parse', () => {});",
        "measure.skip('parse', () => {});",
        'function shadow(measure: { only: () => void }) { measure.only(); }',
      ].join('\n'),
      'src/parser.bench.ts',
    ),
    [3, 4],
  );
  assert.deepEqual(
    focusedLines(
      [
        "import { context as when } from 'mocha';",
        "const { context: group } = require('mocha');",
        "import * as mocha from 'mocha';",
        "import { context as unrelated } from './config';",
        "when.only('case', () => {});",
        "group.only('case', () => {});",
        "mocha.context.only('case', () => {});",
        "unrelated.only('config', () => {});",
        'const context = { only() {} }; context.only();',
        "when.skip('case', () => {});",
        "when.todo('case', () => {});",
        "when.fixme('case', () => {});",
      ].join('\n'),
    ),
    [5, 6, 7],
  );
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
    "import { test, test as nodeTest } from 'node:test';",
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

test('focused-test-committed traces Node options to actual bindings, including CommonJS', () => {
  const source = [
    "const check = require('node:test');",
    "const { test: sub } = require('node:test');",
    'check({ only: true }, () => {});',
    'sub(title, { only: true }, () => {});',
    'function inspect(check) { check({ only: true }); }',
    "function fake(require) { const check = require('node:test'); check({ only: true }); }",
  ].join('\n');
  assert.deepEqual(focusedLines(source, 'src/a.test.cjs'), [3, 4]);
});

test('focused-test-committed checks Node subtests on a proven test context', () => {
  const source = [
    "import check from 'node:test';",
    "check('parent', async (context) => {",
    '  context.runOnly(true);',
    "  await context.test('child', { only: true }, () => {});",
    "  function inspect(context) { context.test('fake', { only: true }, () => {}); }",
    '});',
    'function inspect(check) { check({ only: true }); }',
  ].join('\n');
  assert.deepEqual(focusedLines(source), [4]);
});

test('focused-test-committed checks real runner options and leaves AVA macros alone', () => {
  const source = [
    "import test from 'ava';",
    "import { test as check } from 'vitest';",
    "test('macro', { only: true, exec(context) { context.pass(); } });",
    "check('focused', { only: true, ...null, ...false, ...0, ...'literal' }, () => {});",
    "check('unknown', { only: true, ...options }, () => {});",
    "test.only('focused AVA', () => {});",
    "check.concurrent('focused Vitest', { only: true }, () => {});",
    "function inspect(check) { check('ordinary', { only: true }, () => {}); }",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [4, 6, 7]);
});

test('focused-test-committed accepts Vitest suite aliases and dynamic test titles', () => {
  const source = [
    "import { describe as group, suite as collection, test as check, it as verify } from 'vitest';",
    'group(title, { only: true }, () => {});',
    "collection('collection', { only: true }, () => {});",
    'check(title, { only: true }, () => {});',
    'verify(() => {}, { only: true }, () => {});',
    'check({ only: true }, () => {});',
    'function inspect(group) { group(title, { only: true }, () => {}); }',
    'function inspectTest(check) { check(title, { only: true }, () => {}); }',
  ].join('\n');
  assert.deepEqual(focusedLines(source), [2, 3, 4, 5]);
});

test('focused-test-committed resolves Node and Vitest namespace runner options', () => {
  const source = [
    "import * as nodeTest from 'node:test';",
    "import * as vitest from 'vitest';",
    "import * as ava from 'ava';",
    'nodeTest.test({ only: true }, () => {});',
    "nodeTest['it'](title, { only: true }, () => {});",
    'nodeTest.describe(title, { only: true }, () => {});',
    'vitest.test(title, { only: true }, () => {});',
    "vitest['suite'].concurrent(title, { only: true }, () => {});",
    "nodeTest.test('parent', async (context) => {",
    '  context.runOnly(true);',
    "  await context.test('child', { only: true }, () => {});",
    '});',
    'vitest.test({ only: true }, () => {});',
    'nodeTest.mock.test(title, { only: true }, () => {});',
    'ava.test(title, { only: true }, () => {});',
    'function inspect(vitest) { vitest.test(title, { only: true }, () => {}); }',
    'function inspectNode(nodeTest) { nodeTest.test({ only: true }, () => {}); }',
  ].join('\n');
  assert.deepEqual(focusedLines(source), [4, 5, 6, 7, 8, 11]);
});

test('focused-test-committed requires the Node test context parameter to stay bound to its original value', () => {
  const source = [
    "import test from 'node:test';",
    "test('reassigned', (context) => {",
    '  context = replacement;',
    "  context.test('metadata', { only: true });",
    '});',
    "test('destructured', (context) => {",
    '  ({ context } = replacement);',
    "  context.test('metadata', { only: true });",
    '});',
    "test('unchanged', (context) => {",
    '  function unrelated(context) { context = replacement; }',
    "  context.test('subtest', { only: true });",
    '});',
  ].join('\n');
  assert.deepEqual(focusedLines(source, 'src/reassignment.test.js'), [12]);
});

test('focused-test-committed requires the function returned by .only.each to be invoked', () => {
  const source = [
    'const register = (it.only).each([1, 2]);',
    'it.only.each(rows);',
    'void it.only.each([1, 2]);',
    'void (it.only.each(rows) as Callable);',
    'const table = describe.only.each`a`;',
    '((it.only).each(rows) as Callable);',
    "(it.only).each(rows)('name', () => {});",
    "((it.only).each(rows) as Callable)('name', () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [7, 8]);
});

test('focused-test-committed treats a spread literal with accessors as unknown options', () => {
  const source = [
    "import check from 'node:test';",
    "check('getter', { ...{ get metadata() { this.only = false; return 0; }, only: true } }, () => {});",
    "check('setter', { only: true, ...{ set only(value) {} } }, () => {});",
    "check('nested', { ...{ ...{ get metadata() { return 0; }, only: true } } }, () => {});",
    "check('plain', { ...{ only: true } }, () => {});",
    "check('explicit', { ...{ get metadata() { return 0; } }, only: true }, () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [5, 6]);
});

test('focused-test-committed ignores a test context method replaced by assignment', () => {
  const source = [
    "import check from 'node:test';",
    "check('replaced', (context) => {",
    '  context.test = (_name, options) => options;',
    "  context.test('metadata', { only: true });",
    '});',
    "check('bracketed', (context) => {",
    "  (context as any)['test'] = helper;",
    "  context.test('metadata', { only: true });",
    '});',
    "check('dynamic', (context) => {",
    '  context[name] = helper;',
    "  context.test('metadata', { only: true });",
    '});',
    "check('destructured', (context) => {",
    '  [context.test] = helpers;',
    "  context.test('metadata', { only: true });",
    '});',
    "check('unchanged', (context) => {",
    '  context.name = context.test;',
    '  function unrelated(context) { context.test = helper; }',
    "  context.test('subtest', { only: true });",
    '});',
  ].join('\n');
  assert.deepEqual(focusedLines(source), [21]);
});

test('focused-test-committed flags every .only.each factory that may still run', () => {
  const source = [
    'const run = it.only.each(rows);',
    "run('x', () => {});",
    'const table = (describe.only.each(rows) as Callable);',
    "(table as Callable)('y', () => {});",
    'let reassignable = it.only.each(rows);',
    "reassignable('x', fn);",
    'var hoisted = it.only.each(rows);',
    "hoisted('x', fn);",
    'const original = it.only.each(rows);',
    'const alias = original;',
    "alias('x', fn);",
    'const called = it.only.each(rows);',
    "called.call(null, 'x', fn);",
    'export const shared = it.only.each(rows);',
    'wrap(it.only.each(rows));',
    'const cases = { run: it.only.each(rows) };',
    'const passed = it.only.each(rows);',
    'consume(passed);',
    'const shorthand = it.only.each(rows);',
    'consume({ shorthand });',
    'const listed = it.only.each(rows);',
    'export { listed as renamed };',
  ].join('\n');
  assert.deepEqual(focusedLines(source), [1, 3, 5, 7, 9, 12, 14, 15, 16, 17, 19, 21]);
});

test('focused-test-committed leaves a provably dead .only.each factory alone', () => {
  const source = [
    'it.only.each(rows);',
    'void it.only.each([1, 2]);',
    'void (it.only.each(rows) as Callable);',
    'const unused = it.only.each(rows);',
    "function inspect(unused) { unused('shadowed', () => {}); }",
  ].join('\n');
  assert.deepEqual(focusedLines(source), []);
});

test('focused-test-committed keeps a spread only that is copied before any accessor runs', () => {
  const source = [
    "import check from 'node:test';",
    "check('after', { ...{ only: true, get m() { return 0; } } }, () => {});",
    "check('nested', { ...{ ...{ only: true }, get m() { return 0; } } }, () => {});",
    "check('before', { ...{ get m() { return 0; }, ...{ only: true } } }, () => {});",
    "check('between', { ...{ only: false, get m() { return 0; }, only: true } }, () => {});",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [2, 3]);
});

test('focused-test-committed resolves an imported runner alias before accepting its .only', () => {
  const source = [
    "import check from 'node:test';",
    "import { it as verify } from 'vitest';",
    "(check).only('imported', fn);",
    "verify.only('imported', fn);",
    "function inspect(check) { (check).only('ordinary', fn); }",
    "{ const verify = helper; verify.only('ordinary', fn); }",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [3, 4]);
});

test('focused-test-committed leaves a Vitest .only test that its options switch off', () => {
  const source = [
    "import { test, it as verify, describe } from 'vitest';",
    "import { test as nodeTest } from 'node:test';",
    "test.only('off', { only: false }, fn);",
    "(verify.only)('off', { only: false, timeout: 1 }, fn);",
    "test.only('unknown', { only: false, ...options }, fn);",
    "test.only('on', { only: true }, fn);",
    "describe.only('suite', { only: false }, fn);",
    "nodeTest.only('node', { only: false }, fn);",
    "it.only('unbound', { only: false }, fn);",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [5, 6, 7, 8, 9]);
});

test('focused-test-committed treats only as unknown when an options getter runs before it is copied', () => {
  const source = [
    "import check from 'node:test';",
    "check('before', { get concurrency() { this.only = false; return false; }, only: true }, fn);",
    "check('after', { only: true, get concurrency() { return false; } }, fn);",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [3]);
});

test('focused-test-committed looks past direct options getters that cannot change only', () => {
  const source = [
    "import check from 'node:test';",
    "check('plain', { get concurrency() { return false; }, only: true }, fn);",
    'check({ get timeout() { return 100; }, only: true }, fn);',
    "check('super', { get concurrency() { super.only = false; return false; }, only: true }, fn);",
    "check('later', { get a() { return 0; }, get b() { this.only = false; return 0; }, only: true }, fn);",
    "check('replaced', { get only() { return false; }, only: true }, fn);",
    "check('accessor wins', { only: true, get only() { return false; } }, fn);",
    "check('duplicate off', { get concurrency() { return false; }, only: true, only: false }, fn);",
    "check('setter', { set concurrency(value) { this.only = false; }, only: true }, fn);",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [2, 3, 6, 9]);
});

test('focused-test-committed does not trust source order for direct getters that may be copied early', () => {
  const source = [
    "import check from 'node:test';",
    "check('integer', { only: true, get 0() { this.only = false; return 0; } }, fn);",
    "check('quoted integer', { only: true, get '1'() { this.only = false; return 0; } }, fn);",
    "check('computed integer', { only: true, get [2]() { this.only = false; return 0; } }, fn);",
    "check('redefined', { a: 1, only: true, get a() { this.only = false; return 0; } }, fn);",
    "check('paired', { set a(value) {}, only: true, get ['a']() { this.only = false; return 0; } }, fn);",
    "check('spread key', { ...{ a: 1 }, only: true, get a() { this.only = false; return 0; } }, fn);",
    "check('unknown spread', { ...options, only: true, get a() { this.only = false; return 0; } }, fn);",
    "check('unknown key', { [key]: 1, only: true, get a() { this.only = false; return 0; } }, fn);",
    "check('second getter', { b: 1, only: true, get a() { return this.x; }, get b() { this.only = false; return 0; } }, fn);",
    "check('new key', { only: true, get a() { this.only = false; return 0; } }, fn);",
    "check('other keys', { ...{ b: 1 }, ...null, c: 2, only: true, get a() { return this.x; } }, fn);",
    "check('unreachable', { a: 1, only: true, get 0() { return 0; }, get a() { return 0; } }, fn);",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [11, 12, 13]);
});

test('focused-test-committed treats only canonical array index keys as enumerated early', () => {
  const source = [
    "import check from 'node:test';",
    "check('largest index', { only: true, get 4294967294() { this.only = false; return 0; } }, fn);",
    "check('hex largest index', { only: true, get 0xfffffffe() { this.only = false; return 0; } }, fn);",
    "check('first non-index', { only: true, get 4294967295() { this.only = false; return 0; } }, fn);",
    "check('quoted non-index', { only: true, get '4294967295'() { this.only = false; return 0; } }, fn);",
    "check('noncanonical string', { only: true, get '01'() { this.only = false; return 0; } }, fn);",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [4, 5, 6]);
});

test('focused-test-committed does not trust source order for spread getters that may be copied early', () => {
  const source = [
    "import check from 'node:test';",
    "check('integer', { ...{ only: true, get 0() { this.only = false; return 0; } } }, fn);",
    "check('computed integer', { ...{ only: true, get ['1']() { this.only = false; return 0; } } }, fn);",
    "check('redefined', { ...{ a: 1, only: true, get a() { this.only = false; return 0; } } }, fn);",
    "check('spread key', { ...{ ...{ a: 1 }, only: true, get a() { this.only = false; return 0; } } }, fn);",
    "check('unknown spread', { ...{ ...options, only: true, get a() { this.only = false; return 0; } } }, fn);",
    "check('second getter', { ...{ b: 1, only: true, get a() { return 0; }, get b() { return 0; } } }, fn);",
    "check('new key', { ...{ c: 2, only: true, get a() { return 0; } } }, fn);",
    "check('other keys', { ...{ ...{ b: 1 }, only: true, get a() { return 0; } } }, fn);",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [8, 9]);
});

test('focused-test-committed says a focus can skip other tests', () => {
  const sourceFile = ts.createSourceFile('src/a.test.ts', "it.only('a', fn);", ts.ScriptTarget.Latest, true);
  const [finding] = checkTypeSafetyHygiene(sourceFile, 'src/a.test.ts');
  assert.match(finding.message, /can make the runner skip other tests/);
});

test('focused-test-committed applies only: false through Vitest chain modifiers and invoked .only.each', () => {
  const source = [
    "import { test, describe } from 'vitest';",
    "test.concurrent.only('off', { only: false }, fn);",
    "test.sequential['concurrent'].only('off', { only: false }, fn);",
    "test.only.each([1])('off %s', { only: false }, fn);",
    "test.concurrent.only.each`value`('off', { only: false }, fn);",
    "test.concurrent.only('on', fn);",
    "test.only.each([1])('on %s', fn);",
    'const each = test.only.each([1]);',
    "each('stored %s', { only: false }, fn);",
    "describe.concurrent.only('suite', { only: false }, fn);",
  ].join('\n');
  assert.deepEqual(focusedLines(source), [6, 7, 8, 10]);
});
