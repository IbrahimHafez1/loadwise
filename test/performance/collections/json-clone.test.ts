import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../helpers.js';
import type { Finding } from '../../../lib/shared/types.js';

function check(source: string) {
  return lint(source).filter((finding: Finding) => finding.ruleId === 'json-roundtrip-clone');
}

test('reports a JSON round-trip clone inside a loop', () => {
  const findings = check(
    [
      'export function run(items: object[]) {',
      '  const copies = [];',
      '  for (const item of items) copies.push(JSON.parse(JSON.stringify(item)));',
      '  return copies;',
      '}',
    ].join('\n'),
  );
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /structuredClone/);
});

test('reports a JSON round-trip clone inside an array callback', () => {
  const findings = check(
    'export const run = (items: object[]) => items.map((item) => JSON.parse(JSON.stringify(item)));',
  );
  assert.equal(findings.length, 1);
});

test('reports bracket members and a stringified const parsed once', () => {
  const findings = check(
    [
      'export function run(items: object[]) {',
      '  for (const item of items) {',
      "    JSON['parse'](JSON['stringify'](item));",
      '    (JSON).parse((JSON.stringify(item)));',
      '    const text = JSON.stringify(item);',
      '    JSON.parse(text);',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    findings.map((finding: Finding) => finding.line),
    [3, 4, 6],
  );
});

test('ignores a reused or reassignable stringified value and a shadowed JSON', () => {
  const findings = check(
    [
      'export function run(items: object[], sizes: number[]) {',
      '  for (const item of items) {',
      '    const text = JSON.stringify(item);',
      '    sizes.push(text.length, JSON.parse(text));',
      '    let other = JSON.stringify(item);',
      '    JSON.parse(other);',
      '    const spaced = JSON.stringify(item, null, 2);',
      '    JSON.parse(spaced);',
      '  }',
      '}',
      'export function local(items: object[]) {',
      '  const JSON = { parse: (text: unknown) => text, stringify: (value: unknown) => value };',
      '  return items.map((item) => JSON.parse(JSON.stringify(item)));',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(findings, []);
});

test('ignores a one-off clone, a reviver parse and a plain parse in a loop', () => {
  const findings = check(
    [
      'const defaults = { a: 1 };',
      'export const snapshot = JSON.parse(JSON.stringify(defaults));',
      'export function run(texts: string[]) {',
      '  for (const text of texts) {',
      '    JSON.parse(text);',
      '    JSON.parse(JSON.stringify(defaults), (key, value) => value);',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.equal(findings.length, 0);
});

test('ignores a stringified value hoisted outside the parse loop', () => {
  const findings = check(
    [
      'export function run(items: object[], snapshot: object) {',
      '  const text = JSON.stringify(snapshot);',
      '  return items.map(() => JSON.parse(text));',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(findings, []);
});

test('reports a two-step clone in the handler but skips parsing in a deferred callback', () => {
  const findings = check(
    [
      'declare function defer(callback: () => unknown): void;',
      'export function run(req: any, res: any) {',
      '  const snapshot = JSON.stringify(req.body);',
      '  defer(() => JSON.parse(snapshot));',
      '  const text = JSON.stringify(req.body);',
      '  return res.json(JSON.parse(text));',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [6],
  );
});

test('ignores spread arguments with unknown or multiple runtime arguments', () => {
  const findings = check(`
    export function run(items: object[]) {
      for (const item of items) {
        const text = JSON.stringify(...([item, ['id']] as const));
        JSON.parse(text);
        JSON.parse(...([JSON.stringify(item), (key: string, value: unknown) => value] as const));
      }
    }
  `);
  assert.deepEqual(findings, []);
});

test('ignores a two-step clone split across a handler and a deferred instance initializer', () => {
  const findings = check(`
    export function run(req: any, res: any) {
      const snapshot = JSON.stringify(req.body);
      return class { value = JSON.parse(snapshot); };
    }
  `);
  assert.deepEqual(findings, []);
});

test('ignores unrelated names but recognizes a real shorthand use of the stringified binding', () => {
  const findings = check(
    [
      'export function run(items: object[]) {',
      '  for (const item of items) {',
      '    const text = JSON.stringify(item);',
      '    void { text: 1 };',
      '    { const text = 1; void text; }',
      '    JSON.parse(text);',
      '    const reused = JSON.stringify(item);',
      '    void { reused };',
      '    JSON.parse(reused);',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    findings.map((finding) => finding.line),
    [6],
  );
});

test('recognizes a clone repeated by an outer item callback', () => {
  const findings = check(`
    export function run(items: object[], sizes: number[]) {
      return items.map((item) => {
        const text = JSON.stringify(item);
        return sizes.map(() => JSON.parse(text));
      });
    }
  `);
  assert.equal(findings.length, 1);
});

test('ignores a stringified binding reused as the default in a shorthand assignment', () => {
  const findings = check(`
    declare function send(text: string): void;
    export function run(items: object[]) {
      for (const item of items) {
        const text = JSON.stringify(item);
        let wire = '';
        ({ wire = text } = {});
        send(wire);
        JSON.parse(text);
      }
    }
  `);
  assert.deepEqual(findings, []);
});
