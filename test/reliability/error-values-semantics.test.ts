import assert from 'node:assert/strict';
import test from 'node:test';
import { checkErrorValues } from '../../lib/reliability/error-values.js';
import { withProgram } from '../performance/helpers.js';

const noPackages = {};

function errorRules(source: string, useChecker = true): string[] {
  return withProgram(source, noPackages, (program, sourceFile) =>
    checkErrorValues(sourceFile, 'main.ts', useChecker ? program.getTypeChecker() : undefined).map(
      ({ ruleId }) => ruleId,
    ),
  );
}

const rethrown = ['error-rethrown-without-cause'];
const logged = ['error-logged-without-stack'];

test('the checker keeps every name-based result for code without shadowing', () => {
  const cases: [string, string[]][] = [
    ["try { work(); } catch (err) { throw new Error('work failed'); }", rethrown],
    ["try { work(); } catch (err) { throw new globalThis.Error('work failed'); }", rethrown],
    ["try { work(); } catch (err) { throw (new Error('work failed')); }", rethrown],
    ['try { work(); } catch (error) { throw new TypeError(`bad config ${path}`); }', rethrown],
    ["try { work(); } catch (e) { throw new AggregateError([], 'gave up'); }", rethrown],
    ["try { work(); } catch (e) { throw Error('gave up'); }", rethrown],
    ['try { work(); } catch (err) { throw new Error(config.err); }', rethrown],
    ["try { work(); } catch (err) { throw new Error('work failed', { cause: err }); }", []],
    ["try { work(); } catch (err) { throw new Error('work failed', { cause: previous }); }", []],
    ["try { work(); } catch (err) { throw new domain.Error('not found'); }", []],
    ['try { work(); } catch (err) { throw new Error(`work failed: ${err}`); }', []],
    ["try { work(); } catch (err) { throw new NotFoundException('no such user'); }", []],
    ["try { work(); } catch (_error) { throw new Error('work failed'); }", []],
    ["try { work(); } catch (err) { callbacks.push(() => { throw new Error('later'); }); }", []],
    ["throw 'not found';", ['throw-non-error']],
    ['throw -1n;', ['throw-non-error']],
    ['throw undefined;', ['throw-non-error']],
    ["throw 'failed: ' + reason;", ['throw-non-error']],
    ['throw error;', []],
    ["throw Object.assign(new Error('x'), { status: 404 });", []],
    ['try { work(); } catch (err) { console.error(err.message); }', logged],
    ['try { work(); } catch (err) { console.error((err as Error).message); }', logged],
    ['try { work(); } catch (err) { if (err instanceof Error) console.error(err.message); }', logged],
    [
      'try { work(); } catch (err) { console.error(err.message); try { cleanup(); } catch (err) { console.error(err); } }',
      logged,
    ],
    ['try { work(); } catch (err) { console.error(err); }', []],
    ["try { work(); } catch (err) { logger.error({ err }, 'failed'); }", []],
    ['try { work(); } catch (err) { console.error(err.message); throw err; }', []],
    ['try { work(); } catch (err) { console.error(err.message); process.exit(1); }', []],
    ['try { work(); } catch (err) { console.error(err.message); report(err); }', []],
    ["try { work(); } catch (err) { logger.warn('failed: ' + err.message); }", []],
  ];
  for (const [source, expected] of cases) {
    assert.deepEqual(errorRules(source), expected, source);
    assert.deepEqual(errorRules(source, false), expected, `${source} (no checker)`);
  }
});

test('error-rethrown-without-cause ignores a local class that shadows a built-in error name', () => {
  const local = `class Error { constructor(readonly text: string) {} }
try { work(); } catch (err) { throw new Error('work failed'); }
export {};`;
  assert.deepEqual(errorRules(local), []);
  const parameter = `export function run(TypeError: new (text: string) => object) {
  try { work(); } catch (err) { throw new TypeError('work failed'); }
}`;
  assert.deepEqual(errorRules(parameter), []);
  assert.deepEqual(
    errorRules("try { work(); } catch (err) { throw new TypeError('work failed'); }\nexport {};"),
    rethrown,
  );
});

test('error-rethrown-without-cause needs the global object behind window.Error', () => {
  const shadowed = `export function run(window: { Error: new (text: string) => object }) {
  try { work(); } catch (err) { throw new window.Error('work failed'); }
}`;
  assert.deepEqual(errorRules(shadowed), []);
  assert.deepEqual(errorRules("try { work(); } catch (err) { throw new window.Error('work failed'); }"), rethrown);
});

test('error-rethrown-without-cause reads a bracket member of the global object', () => {
  assert.deepEqual(
    errorRules("try { work(); } catch (err) { throw new globalThis['Error']('work failed'); }"),
    rethrown,
  );
  assert.deepEqual(errorRules("try { work(); } catch (err) { throw new domain['Error']('work failed'); }"), []);
  assert.deepEqual(errorRules("try { work(); } catch (err) { throw new globalThis['AppError']('work failed'); }"), []);
});

test('error-rethrown-without-cause accepts a quoted or computed cause key', () => {
  for (const options of ["{ 'cause': previous }", "{ ['cause']: previous }", '({ cause: previous })'])
    assert.deepEqual(
      errorRules(`try { work(); } catch (err) { throw new Error('work failed', ${options}); }`),
      [],
      options,
    );
  for (const options of ['{ reason: previous }', '{ [causeKey]: previous }'])
    assert.deepEqual(
      errorRules(`try { work(); } catch (err) { throw new Error('work failed', ${options}); }`),
      rethrown,
      options,
    );
});

test('error-rethrown-without-cause does not count a nested binding or key that reuses the caught name', () => {
  const sources = [
    'try { work(); } catch (err) { throw new Error(describe((err: Error) => err.message)); }',
    "try { work(); } catch (err) { throw new Error(format({ err: 'failed' })); }",
  ];
  for (const source of sources) {
    assert.deepEqual(errorRules(source), rethrown, source);
    assert.deepEqual(errorRules(source, false), [], `${source} (no checker)`);
  }
  for (const source of [
    'try { work(); } catch (err) { throw new Error(describe(() => err.message)); }',
    'try { work(); } catch (err) { throw new Error(format({ err })); }',
  ])
    assert.deepEqual(errorRules(source), [], source);
});

test('error-rethrown-without-cause does not count a nested catch that reuses the caught name, with or without a checker', () => {
  const nested =
    'try { work(); } catch (err) { throw new Error(run(() => { try { return 1; } catch (err) { return err; } })); }';
  assert.deepEqual(errorRules(nested), rethrown);
  assert.deepEqual(errorRules(nested, false), rethrown);
  const outer =
    'try { work(); } catch (err) { throw new Error(run(() => { try { return 1; } catch { return err; } })); }';
  assert.deepEqual(errorRules(outer), []);
  assert.deepEqual(errorRules(outer, false), []);
});

test('error-logged-without-stack does not count a callback parameter that reuses the caught name', () => {
  const reused =
    'try { work(); } catch (err) { console.error(err.message); items.forEach((err) => console.error(err)); }';
  assert.deepEqual(errorRules(reused), logged);
  assert.deepEqual(errorRules(reused, false), []);
  const outer =
    'try { work(); } catch (err) { console.error(err.message); items.forEach((item) => console.error(err)); }';
  assert.deepEqual(errorRules(outer), []);
});

test('error-logged-without-stack reads a bracket message as the message', () => {
  for (const useChecker of [true, false]) {
    assert.deepEqual(errorRules("try { work(); } catch (err) { console.error(err['message']); }", useChecker), logged);
    assert.deepEqual(
      errorRules("try { work(); } catch (err) { console.error(err['message'], err['stack']); }", useChecker),
      [],
    );
  }
});

test('error-logged-without-stack recognises process.exit through syntax variants and the process module', () => {
  const exits = ["process['exit'](1);", '(process).exit(1);', 'process?.exit(1);'];
  for (const exit of exits)
    for (const useChecker of [true, false])
      assert.deepEqual(
        errorRules(`try { work(); } catch (err) { console.error(err.message); ${exit} }`, useChecker),
        [],
        exit,
      );
  const imported = `import proc from 'node:process';
try { work(); } catch (err) { console.error(err.message); proc.exit(1); }`;
  assert.deepEqual(errorRules(imported), []);
  const namespace = `import * as proc from 'process';
try { work(); } catch (err) { console.error(err.message); proc.exit(1); }`;
  assert.deepEqual(errorRules(namespace), []);
  assert.deepEqual(errorRules('try { work(); } catch (err) { console.error(err.message); worker.exit(1); }'), logged);
});

test('error-logged-without-stack does not treat a local process as ending the program', () => {
  const local = `export function handle(process: { exit(code: number): void }) {
  try { work(); } catch (err) { console.error(err.message); process.exit(1); }
}`;
  assert.deepEqual(errorRules(local), logged);
  assert.deepEqual(errorRules(local, false), []);
});

test('error-rethrown-without-cause reads cause only from the built-in error options argument', () => {
  const prefix = 'declare const previous: Error; declare function work(): void;';
  const iterable = '{ cause: previous, *[Symbol.iterator]() { yield previous; } }';
  for (const [expression, expected] of [
    [`new AggregateError(${iterable}, 'failed')`, rethrown],
    [`AggregateError(${iterable}, 'failed', { ['cause']: previous })`, []],
    ["new globalThis['AggregateError']([], 'failed', { cause: previous })", []],
    ["TypeError('failed', { cause: previous })", []],
    ["new Error(({ cause: previous, toString: () => 'failed' }) as unknown as string)", rethrown],
  ] as const) {
    const source = `${prefix} try { work(); } catch (failure) { throw ${expression}; }`;
    assert.deepEqual(errorRules(source), expected, expression);
  }
});

test('a global Error interface extension leaves the built-in constructor visible', () => {
  const files = { 'global.ts': 'export {}; declare global { interface Error { code?: string } }' };
  const source =
    "declare function work(): void; export function run() { try { work(); } catch (failure) { throw new Error('failed'); } }";
  const findings = withProgram(source, files, (program, sourceFile) =>
    checkErrorValues(sourceFile, 'main.ts', program.getTypeChecker()).map(({ ruleId }) => ruleId),
  );
  assert.deepEqual(findings, rethrown);
});

test('a CommonJS process property does not stand for the process module', () => {
  for (const binding of [
    "const proc = require('node:process').default;",
    "import nodeProcess = require('node:process'); const proc = nodeProcess.default;",
    "const { default: proc } = require('node:process');",
    "const proc = require('node:process').process;",
  ]) {
    const source = `${binding} try { work(); } catch (failure) { console.error(failure.message); proc.exit(1); }`;
    assert.deepEqual(errorRules(source), logged, binding);
  }
});

test('a real process import or require remains valid through a constant alias', () => {
  for (const binding of [
    "import nodeProcess from 'node:process'; const proc = nodeProcess;",
    "import * as nodeProcess from 'node:process'; const proc = nodeProcess.default;",
    "const nodeProcess = require('node:process'); const proc = nodeProcess;",
    "import nodeProcess = require('node:process'); const proc = nodeProcess;",
  ]) {
    const source = `${binding} try { work(); } catch (failure) { console.error(failure.message); proc.exit(1); }`;
    assert.deepEqual(errorRules(source), [], binding);
  }
});
test('a spread through the error options position can preserve the cause', () => {
  const prefix = 'declare const previous: Error; declare function work(): void;';
  for (const [details, thrown, expected] of [
    ["[[], 'failed']", 'new AggregateError(...details, { cause: previous })', []],
    ["['failed', { cause: previous }]", 'Error(...details)', []],
    ['[]', "new Error('failed', {}, ...details)", rethrown],
  ] as const) {
    const source = `${prefix} const details = ${details} as const;
      try { work(); } catch (failure) { throw ${thrown}; }`;
    assert.deepEqual(errorRules(source), expected, thrown);
  }
});

test('throw-non-error distinguishes the global undefined from a local binding', () => {
  const local = 'export function fail(undefined: Error) { throw undefined; }';
  const global = 'export function fail() { throw undefined; }';
  assert.deepEqual(errorRules(local), []);
  assert.deepEqual(errorRules(global), ['throw-non-error']);
  assert.deepEqual(errorRules(global, false), ['throw-non-error']);
});
