import assert from 'node:assert/strict';
import test from 'node:test';
import type { Node } from 'typescript';
import { ts } from '../../lib/performance/engine/compiler.js';
import { analyzeFile } from '../../lib/reliability/analyze.js';
import { checkPromiseUsage } from '../../lib/reliability/promise-usage.js';
import { withProgram } from '../performance/helpers.js';

const nativeFixture =
  process.env.PERF_CHECK_TEST_NATIVE === '1' ? await import('../performance/native-fixture.js') : undefined;

function scan(source: string, analyze = analyzeFile) {
  if (nativeFixture) return nativeFixture.withNativeFixture('main.ts', { 'main.ts': source }, analyze);
  return withProgram(source, {}, analyze);
}

test('native array predicates report definite asynchronous return types', () => {
  const findings = scan(`
    const rows: readonly number[] = [1, 2];
    const visible = async (_row: number) => false;
    rows.filter(visible);
    rows.some(async (row) => row > 0);
    rows.every(visible);
    rows.find(visible);
    rows.findIndex(visible);
    rows.filter((row) => row > 0);
    rows.some((row) => row > 0 ? Promise.resolve(true) : false);
    await Promise.all(rows.map(visible));
    const custom = { async filter(callback: (item: number) => Promise<boolean>) { return callback(1); } };
    await custom.filter(visible);
    const customSome: { some: number[]['some'] } = { some: () => false };
    customSome.some(async () => true);
  `).filter(({ ruleId }) => ruleId === 'async-array-predicate');

  assert.deepEqual(
    findings.map(({ line }) => line),
    [4, 5, 6, 7, 8],
  );
  assert.ok(findings.every(({ message, fix }) => /truthy/.test(message) && !fix));
});

test('without strictNullChecks only async functions prove a promise predicate', () => {
  const source = `
    interface Task { pending?: Promise<void>; inflight?: Promise<boolean> }
    const tasks: Task[] = [];
    tasks.filter((task) => task.pending);
    tasks.some((task) => task.inflight);
    const visible = async (_task: Task) => false;
    async function ready(_task: Task) { return true; }
    tasks.filter(visible);
    tasks.every(ready);
    tasks.some(async (task) => task.inflight !== undefined);
  `;
  const lines = (strict: boolean) =>
    withProgram(source, {}, analyzeFile, { strict })
      .filter(({ ruleId }) => ruleId === 'async-array-predicate')
      .map(({ line }) => line);
  assert.deepEqual(lines(false), [8, 9, 10]);
  assert.deepEqual(lines(true), [8, 9, 10]);
});

test('native array predicates ignore replaced methods by receiver and member identity', () => {
  const findings = scan(
    [
      'const rows: number[] = [1];',
      'rows.some = () => false;',
      'rows.some(async () => true);',
      'rows.every(async () => true);',
      'const other: number[] = [2];',
      'const alias = other;',
      'alias["some"] = () => false;',
      'other.some(async () => true);',
      'const untouched: number[] = [3];',
      'untouched.some(async () => true);',
      'function unrelated(rows: number[]) { rows.every = () => false; }',
      'const holder = { rows: [4], other: [5] };',
      'const nested = holder.rows;',
      'nested.some = () => false;',
      'holder["rows"].some(async () => true);',
      'holder.other.some(async () => true);',
    ].join('\n'),
  ).filter(({ ruleId }) => ruleId === 'async-array-predicate');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [4, 10, 16],
  );
});

test('array predicates reuse a long const alias chain when array members have writes', (context) => {
  const aliasCount = 32;
  const predicateCount = 12;
  const tail = `receiver${aliasCount - 1}`;
  const prefix = [
    'const rows: number[] = [1];',
    ...Array.from(
      { length: aliasCount },
      (_, index) => `const receiver${index} = ${index ? `receiver${index - 1}` : 'rows'};`,
    ),
    'rows.some = () => false;',
  ];
  const source = [
    ...prefix,
    ...Array.from({ length: predicateCount }, () => `${tail}.some(async () => true); ${tail}.every(async () => true);`),
  ].join('\n');
  let aliasLookups = 0;
  const findings = scan(source, (program, sourceFile) => {
    const checker = program.getTypeChecker();
    const getSymbolAtLocation = checker.getSymbolAtLocation.bind(checker);
    context.mock.method(checker, 'getSymbolAtLocation', (node: Node) => {
      if (ts.isIdentifier(node) && /^receiver[0-9]+$/.test(node.text)) aliasLookups++;
      return getSymbolAtLocation(node);
    });
    return checkPromiseUsage(sourceFile, 'main.ts', checker, true);
  });
  assert.deepEqual(
    findings.map(({ ruleId, line }) => [ruleId, line]),
    Array.from({ length: predicateCount }, (_, index) => ['async-array-predicate', prefix.length + index + 1]),
  );
  assert.ok(aliasLookups <= aliasCount + 2 * predicateCount, `unexpected alias lookups: ${aliasLookups}`);
});

test('array predicate writes follow this across methods and keep receiver scopes distinct', () => {
  const findings = scan(
    [
      'class Rows {',
      '  rows: number[] = [1];',
      '  static rows: number[] = [2];',
      '  replace() { this.rows.some = () => false; }',
      '  check() { this["rows"].some(async () => true); }',
      '  static check() { this.rows.some(async () => true); }',
      '  others() { this.rows.every(async () => true); }',
      '  nested() { function unrelated(this: { rows: number[] }) { this.rows.some(async () => true); } }',
      '}',
      'class Other { rows: number[] = []; check() { this.rows.some(async () => true); } }',
      'function local(this: { rows: number[] }) { this.rows.some = () => false; this.rows.some(async () => true); }',
    ].join('\n'),
  ).filter(({ ruleId }) => ruleId === 'async-array-predicate');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [6, 7, 8, 10],
  );
});

test('built-in Promise constructors report inline and resolved async executors', () => {
  const findings = scan(`
    const lookup = () => Promise.reject(new Error('lookup failed'));
    export function inline() { return new Promise<string>(async (resolve) => resolve(await lookup())); }
    async function execute(resolve: (value: string) => void) { resolve(await lookup()); }
    export function named() { return new Promise<string>(execute); }
    const alias = async (resolve: (value: string) => void) => resolve(await lookup());
    export function constant() { return new Promise<string>(alias); }
    export function forwarded() { return new Promise<string>((resolve, reject) => lookup().then(resolve, reject)); }
    export async function ordinary() { return await lookup(); }
    export function custom(Promise: new (callback: () => Promise<void>) => unknown) { return new Promise(async () => {}); }
    export function shadowed(Promise: PromiseConstructor) { return new Promise(async () => {}); }
    async function reassigned() {}
    reassigned = () => Promise.resolve();
    new Promise(reassigned);
    async function reassignedByPattern() {}
    ({ reassignedByPattern } = { reassignedByPattern() { return Promise.resolve(); } });
    new Promise(reassignedByPattern);
    function syncExecutor() {}
    new Promise(syncExecutor);
    async function* generator() {}
    new Promise(generator);
    new Promise(async function* () {});
  `).filter(({ ruleId }) => ruleId === 'async-promise-executor');

  assert.deepEqual(
    findings.map(({ line }) => line),
    [3, 5, 7],
  );
  assert.ok(findings.every(({ message, fix }) => /pending/.test(message) && !fix));
});

test('async executors whose whole body forwards failures from a try to reject are not reported', () => {
  const findings = scan(`
    declare function lookup(): Promise<string>;
    declare function cleanup(): void;
    new Promise<string>(async (resolve, reject) => {
      try { resolve(await lookup()); } catch (error) { reject(error); }
    });
    new Promise<string>(async (done, fail) => {
      try { done(await lookup()); } catch { fail(new Error('lookup failed')); } finally { cleanup(); }
    });
    async function execute(resolve: (value: string) => void, reject: (reason: unknown) => void) {
      try { resolve(await lookup()); } catch (error) { reject(error); }
    }
    new Promise<string>(execute);
    new Promise<string>(async (resolve, reject) => {
      const value = await lookup();
      try { resolve(value); } catch (error) { reject(error); }
    });
    new Promise<string>(async (resolve, reject) => {
      try { resolve(await lookup()); } catch (error) { console.log(error); }
    });
    new Promise<string>(async (resolve, reject) => {
      try { resolve(await lookup()); } catch (error) { await lookup(); reject(error); }
    });
    new Promise<string>(async (resolve, reject) => {
      try { resolve(await lookup()); } catch (error) { reject(error); } finally { await lookup(); }
    });
    new Promise<string>(async (resolve, reject) => {
      try { resolve(await lookup()); } catch (error) { const reject = cleanup; reject(); }
    });
    new Promise<string>(async (resolve, reject) => {
      try { resolve(await lookup()); } catch (error) {
        if (error instanceof TypeError) { return reject(new Error(error.message)); }
        reject(error);
      }
    });
    new Promise<string>(async (resolve, reject) => {
      try { resolve(await lookup()); } catch (error) { if (error instanceof TypeError) reject(error); }
    });
  `).filter(({ ruleId }) => ruleId === 'async-promise-executor');

  assert.deepEqual(
    findings.map(({ line }) => line),
    [14, 18, 21, 24, 27, 36],
  );
});

test('named Promise executors look up each write once and distinguish shadowed bindings', (context) => {
  const source = [
    'async function safe() {}',
    'function shadow() { async function safe() {} safe = () => Promise.resolve(); }',
    'async function changed() {}',
    'changed = () => Promise.resolve();',
    ...Array.from({ length: 8 }, () => 'new Promise(safe); new Promise(changed);'),
  ].join('\n');
  let lookedUpWrites = 0;
  const findings = scan(source, (program, sourceFile) => {
    const checker = program.getTypeChecker();
    const getSymbolAtLocation = checker.getSymbolAtLocation.bind(checker);
    context.mock.method(checker, 'getSymbolAtLocation', (node: Node) => {
      if (ts.isIdentifier(node) && ts.isAssignmentTarget(node)) lookedUpWrites++;
      return getSymbolAtLocation(node);
    });
    return checkPromiseUsage(sourceFile, 'main.ts', checker, true);
  });
  assert.deepEqual(
    findings.map(({ line }) => line),
    [5, 6, 7, 8, 9, 10, 11, 12],
  );
  assert.equal(lookedUpWrites, 2);
});

test('named Promise executors share the declaration write index across referring files', (context) => {
  const calls = 'new Promise(unchanged); new Promise(changed);';
  withProgram(
    calls,
    {
      'other.ts': calls,
      'declarations.ts': 'async function unchanged() {} async function changed() {} changed = () => Promise.resolve();',
    },
    (program, main) => {
      const other = program.getSourceFiles?.().find((file) => file.fileName.endsWith('other.ts'));
      assert.ok(other);
      const checker = program.getTypeChecker();
      const getSymbolAtLocation = checker.getSymbolAtLocation.bind(checker);
      let lookedUpWrites = 0;
      context.mock.method(checker, 'getSymbolAtLocation', (node: Node) => {
        if (ts.isIdentifier(node) && node.text === 'changed' && ts.isAssignmentTarget(node)) lookedUpWrites++;
        return getSymbolAtLocation(node);
      });
      for (const file of [main, other]) {
        const findings = checkPromiseUsage(file, file.fileName, checker, true);
        assert.deepEqual(
          findings.map(({ column }) => column),
          [13],
        );
      }
      assert.equal(lookedUpWrites, 1);
    },
    { moduleDetection: ts.ModuleDetectionKind.Legacy },
  );
});

test('replacing the global Promise does not prove built-in executor semantics', () => {
  for (const target of ['Promise', 'globalThis.Promise', 'globalThis["Promise"]']) {
    const source = [
      'declare const replacement: PromiseConstructor;',
      target + ' = replacement;',
      'new Promise(async () => {});',
    ].join('\n');
    assert.deepEqual(
      scan(source).filter(({ ruleId }) => ruleId === 'async-promise-executor'),
      [],
      target,
    );
  }

  const findings = scan(`
    function customize(Promise: PromiseConstructor, replacement: PromiseConstructor) {
      Promise = replacement;
    }
    new Promise(async () => {});
  `).filter(({ ruleId }) => ruleId === 'async-promise-executor');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [5],
  );
});

test('const aliases prove a global Promise write without confusing unrelated objects', () => {
  const lines = [
    'declare const replacement: PromiseConstructor;',
    'const host = globalThis;',
    'const alias = host;',
    'alias["Promise"] = replacement;',
    'new Promise(async () => {});',
  ];
  assert.deepEqual(
    scan(lines.join('\n')).filter(({ ruleId }) => ruleId === 'async-promise-executor'),
    [],
  );

  lines[1] = 'const host = { Promise };';
  const findings = scan(lines.join('\n')).filter(({ ruleId }) => ruleId === 'async-promise-executor');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [5],
  );
});
