import assert from 'node:assert/strict';
import test from 'node:test';
import { executable } from '../../../lib/performance/engine/native-runtime.js';
import { lint } from '../helpers.js';
import type { Finding } from '../../../lib/shared/types.js';

const ruleId = 'js-fixed-regexp-in-loop';
const source = `function scan(values: string[], pattern: string, flags: string) {
  for (const value of values) {
    new RegExp('abc', 'i').test(value);
    (new RegExp('def')).exec(value);
    new RegExp('abc', 'g').test(value);
    new RegExp('abc', 'y').test(value);
    new RegExp('abc', 'ii').test(value);
    new RegExp('abc', 'uv').test(value);
    new RegExp('abc', 'z').test(value);
    new RegExp(pattern, 'i').test(value);
    new RegExp('abc', flags).test(value);
    new RegExp('[').test(value);
    const escapes = new RegExp('abc');
    values.includes(escapes.source);
  }
  new RegExp('abc').test(pattern);
  for (const item of ['one']) new RegExp('abc').test(item);
  do { new RegExp('abc').test(pattern); } while (false);
  while (true) { new RegExp('abc').test(pattern); break; }
  do { new RegExp('abc').test(pattern); break; } while (true);
  while (true) { const match = new RegExp('abc').test(pattern); break; }
  do { const [match] = new RegExp('abc').exec(pattern) ?? []; break; } while (false);
  do { const match = (new RegExp('abc').exec(pattern)); break; } while (true);
}
function custom(RegExp: new (text: string) => { test(value: string): boolean }, values: string[]) {
  for (const value of values) new RegExp('abc').test(value);
}`;

function assertContextualFindings(findings: readonly Finding[]): void {
  const matched = findings.filter((finding) => finding.ruleId === ruleId);
  assert.deepEqual(
    matched.map(({ line, column }) => [line, column]),
    [
      [3, 5],
      [4, 6],
    ],
  );
  assert.ok(matched.every(({ contextualReason, fix }) => contextualReason && !fix));
}

test('fixed RegExp allocation reports only immediate stateless use in repeated work', () => {
  assertContextualFindings(lint(source));
});

test('fixed RegExp allocation defers to the effective file rule selection', () => {
  const selected: [string, string][] = [];
  const findings = lint(
    source,
    {},
    {
      performanceRuleEnabled(rule: string, filename: string) {
        selected.push([rule, filename]);
        return false;
      },
    },
  );
  assert.equal(
    findings.some((finding) => finding.ruleId === ruleId),
    false,
  );
  assert.deepEqual(
    selected.map(([rule]) => rule),
    [ruleId],
  );
  assert.match(selected[0][1], /main[.]ts$/);
});

function assertQuietForGlobalChanges(scan: (input: string) => readonly Finding[]): void {
  for (const change of [
    'RegExp = custom;',
    "globalThis['RegExp'] = custom;",
    'RegExp.prototype.test = () => false;',
    'RegExp.prototype.exec = () => null;',
    "Object.defineProperty(globalThis, 'RegExp', { value: custom });",
    "Object.defineProperty(RegExp.prototype, 'exec', { value: () => null });",
    "Reflect.defineProperty(globalThis, 'RegExp', { value: custom });",
    'Object.assign(RegExp.prototype, { test() { return true; } });',
    "Object.assign(globalThis['RegExp'].prototype, {}, { ['exec']: () => null });",
    'Object.assign(globalThis, { RegExp: custom });',
  ]) {
    const findings = scan(`export function scan(values: string[], custom: RegExpConstructor) {
      ${change}
      for (const value of values) new RegExp('abc').test(value);
    }`);
    assert.equal(
      findings.some((finding) => finding.ruleId === ruleId),
      false,
      change,
    );
  }
}

test('fixed RegExp allocation respects direct changes to the global constructor and its methods', () => {
  assertQuietForGlobalChanges(lint);
});

function assertUnrelatedAssign(scan: (input: string) => readonly Finding[]): void {
  const controls = [
    'Object.assign(RegExp.prototype, { toString() { return "abc"; } });',
    'const Object = { assign() {} }; Object.assign(RegExp.prototype, { test() { return true; } });',
    'Object.assign({}, { test() { return true; } });',
  ];
  for (const control of controls) {
    const findings = scan(`function scan(values: string[]) {
  ${control}
  for (const value of values) new RegExp('abc').test(value);
}`).filter((finding) => finding.ruleId === ruleId);
    assert.deepEqual(
      findings.map(({ line, column }) => [line, column]),
      [[3, 31]],
      control,
    );
  }
}

test('unrelated property copies and a shadowed Object.assign preserve the finding', () => {
  assertUnrelatedAssign(lint);
});

function assertCanBypassBreak(scan: (input: string) => readonly Finding[]): void {
  const findings = scan(`function scan(value: string, repeat: boolean) {
  while (true) {
    new RegExp('abc').test(value);
    if (repeat) continue;
    break;
  }
  do {
    new RegExp('def').test(value);
    if (repeat) continue;
    break;
  } while (repeat);
}`).filter((finding) => finding.ruleId === ruleId);
  assert.deepEqual(
    findings.map(({ line, column }) => [line, column]),
    [
      [3, 5],
      [8, 5],
    ],
  );
}

test('fixed RegExp allocation still reports when a continue can bypass the terminal break', () => {
  assertCanBypassBreak(lint);
});

let nativeUnavailable: string | false = false;
try {
  executable();
} catch {
  nativeUnavailable = 'optional native compiler is absent';
}

test(
  'the native compiler preserves fixed RegExp allocation and safe controls',
  { skip: nativeUnavailable },
  async () => {
    const { lint: lintNative } = await import('../native-fixture.js');
    assertContextualFindings(lintNative(source, {}));
    assertQuietForGlobalChanges((input) => lintNative(input, {}));
    assertUnrelatedAssign((input) => lintNative(input, {}));
    assertCanBypassBreak((input) => lintNative(input, {}));
  },
);
