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

test('distinguishes typed JSON wire conversion from repeated plain-data cloning', () => {
  const findings = check(`
    interface Row { toJSON(): string }
    export function wire(rows: Row[]) {
      return rows.map(row => JSON.parse(JSON.stringify(row)));
    }
    export function clone(items: object[]) {
      return items.map(() => JSON.parse(JSON.stringify({ tags: ['old'], enabled: true })));
    }
  `);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [7],
  );
});

test('conversion comments apply only to local statements with explicit conversion intent', () => {
  const findings = check(
    [
      'export function copy(rows: object[]) {',
      '  // JSON is required for this outer statement',
      '  rows.map(row => JSON.parse(JSON.stringify(row)));',
      '  return rows.map(row => {',
      '    // normalize rows, skip ObjectId lookups',
      '    const copied = JSON.parse(JSON.stringify(row));',
      '    // Convert the ObjectId to a JSON value.',
      '    return [copied, JSON.parse(JSON.stringify(row))];',
      '  });',
      '}',
    ].join('\n'),
  );
  assert.deepEqual(
    findings.map(({ line }) => line),
    [3, 6],
  );
});

test('reports a plain-data clone when toJSON is a data property', () => {
  const findings = check(`
    export function copy(rows: Array<{ toJSON: string | boolean; id: number }>) {
      return rows.map(row => JSON.parse(JSON.stringify(row)));
    }
  `);
  assert.equal(findings.length, 1);
});

test('recognizes a local explanation for required JSON conversion after a sentence clause', () => {
  const findings = check(`
    export function copy(rows: object[]) {
      return rows.map(row => {
        // Polymorphic fields are not known here, JSON.parse needed.
        const converted = JSON.parse(JSON.stringify(row));
        // The caller asks whether JSON.parse is needed here?
        return [converted, JSON.parse(JSON.stringify(row))];
      });
    }
  `);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [7],
  );
});

test('keeps BSON group conversion quiet and reports cloning a plain record made from that ID', () => {
  const findings = lint(
    `
    import { ObjectId } from 'bson';
    declare const collection: { aggregate(): Promise<Array<{ _id: ObjectId }>> };
    function makePlainRecord(id: ObjectId) { return { id: id.toHexString() }; }
    export function copy() {
      return collection.aggregate().then(rows => rows.map(row => {
        JSON.parse(JSON.stringify(row._id));
        JSON.parse(JSON.stringify(new ObjectId(row._id)));
        return JSON.parse(JSON.stringify(makePlainRecord(row._id)));
      }));
    }
    `,
    {
      'node_modules/bson/index.d.ts':
        'export declare class ObjectId { constructor(value: ObjectId); toHexString(): string; toJSON(): string; }',
    },
  ).filter(({ ruleId }) => ruleId === 'json-roundtrip-clone');
  assert.deepEqual(
    findings.map(({ line }) => line),
    [9],
  );
});

test('keeps BSON group projection quiet without exempting helpers that create plain objects', () => {
  const findings = check(`
    import type { PipelineStage } from 'mongoose';
    type GroupId = { field: unknown } | string;
    declare const rows: { aggregate(pipeline: PipelineStage[]): Promise<Array<{ _id: GroupId }>> };
    const project = (id: GroupId) => {
      if (typeof id === 'object') return id.field;
      return id;
    };
    const wrap = (id: GroupId) => ({ id });
    export function result() {
      return rows.aggregate([]).then(items => items.map(item => {
        JSON.parse(JSON.stringify(project(item._id)));
        return JSON.parse(JSON.stringify(wrap(item._id)));
      }));
    }
  `);
  assert.deepEqual(
    findings.map(({ line }) => line),
    [13],
  );
});

test('reports cloning a known plain-data property projected from a MongoDB group key', () => {
  const findings = check(`
    import type { PipelineStage } from 'mongoose';
    type GroupId = { field: { id: string } };
    declare const rows: { aggregate(pipeline: PipelineStage[]): Promise<Array<{ _id: GroupId }>> };
    const project = (id: GroupId) => {
      return id.field;
    };
    export function result() {
      return rows.aggregate([]).then(items =>
        items.map(item => JSON.parse(JSON.stringify(project(item._id)))),
      );
    }
  `);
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

test('ignores repeated cloning during module initialization', () => {
  const findings = check(`
    const raw = [{ name: 'first' }, { name: 'second' }];
    export const descriptions: object[] = [];
    for (const item of raw) descriptions.push(JSON.parse(JSON.stringify(item)));
  `);
  assert.deepEqual(findings, []);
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
