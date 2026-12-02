import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareOpenApi } from '../../lib/performance/contracts/openapi.js';

function contract(request: unknown, response: unknown) {
  return JSON.stringify({
    openapi: '3.1.0',
    paths: {
      '/orders': {
        post: {
          requestBody: { content: { 'application/json': { schema: request } } },
          responses: { 200: { content: { 'application/json': { schema: response } } } },
        },
      },
    },
  });
}

test('invalid entry shapes do not masquerade as an empty contract', () => {
  const valid = contract({}, {});
  for (const invalid of ['[]', 'true', '{"paths":[]}', '{"webhooks":false}']) {
    assert.throws(() => compareOpenApi(valid, invalid), /expected an OpenAPI document/);
  }
});

test('OpenAPI 3.1 accepts Boolean schemas and treats false as accepting no values', () => {
  const previous = contract({ $ref: './input.json' }, true);
  const next = contract({ $ref: './input.json' }, false);
  const unresolved: string[] = [];
  const compare = (before: string, after: string) =>
    compareOpenApi(before, after, {
      entryFile: 'openapi.json',
      readDocument: (side) => (side === 'old' ? 'true' : 'false'),
      onUnresolved: (_side, _file, ref) => unresolved.push(ref),
    });
  assert.deepEqual(
    compare(previous, next).map(({ ruleId }) => ruleId),
    ['api-type-changed'],
  );
  assert.deepEqual(unresolved, []);
  const pathReference = JSON.stringify({ openapi: '3.1.0', paths: { '/orders': { $ref: './input.json' } } });
  const inlinePath = JSON.stringify({ openapi: '3.1.0', paths: { '/orders': { get: {} } } });
  compare(pathReference, inlinePath);
  compare(inlinePath, pathReference);
  assert.deepEqual(unresolved, ['./input.json', './input.json']);
});

test('only shared array and object branches compare their fields', () => {
  const object = { type: 'object', required: ['id'], properties: { id: { type: 'string' } } };
  const array = { type: 'array', items: object };
  const union = { ...array, ...object, type: ['object', 'array'] };
  assert.deepEqual(compareOpenApi(contract(array, union), contract(union, object)), []);
  const missing = { ...union, items: { type: 'object' } };
  assert.match(compareOpenApi(contract(union, union), contract(union, missing))[0].message, /\[\]\.id.*removed/);
});

test('unrestricted items and implicit root constraints keep compatible schemas quiet', () => {
  const unrestricted = { type: 'array' };
  const strings = { type: 'array', items: { type: 'string' } };
  const numbers = { type: 'array', items: { type: 'number' } };
  const before = contract({ type: 'string' }, unrestricted);
  const after = contract({ properties: {} }, strings);
  assert.deepEqual(compareOpenApi(before, after), []);
  assert.equal(compareOpenApi(contract(strings, strings), contract(numbers, numbers)).length, 2);
});

test('referenced parameter schema changes point to the schema file', () => {
  const original = JSON.stringify({
    openapi: '3.1.0',
    paths: {
      '/orders': { get: { parameters: [{ in: 'query', name: 'count', schema: { $ref: './count.json' } }] } },
    },
  });
  const findings = compareOpenApi(original, original, {
    entryFile: 'openapi.json',
    readDocument: (side) => (side === 'old' ? '{"type":"number","enum":[1,2]}' : '{"type":"integer","enum":[1]}'),
    onUnresolved: () => assert.fail('Expected a resolved schema'),
  });
  assert.deepEqual(
    findings.map(({ ruleId, file }) => [ruleId, file]),
    [
      ['api-type-changed', 'count.json'],
      ['api-enum-value-removed', 'count.json'],
    ],
  );
});

test('inline and referenced Path Item members retain their operations and source positions', () => {
  const parameters = [{ in: 'query', name: 'filter', required: true }];
  const entry = (item: object) => JSON.stringify({ openapi: '3.1.0', paths: { '/orders': item } });
  const previous = entry({ get: {}, post: {} });
  const next = entry({ get: {}, $ref: './path.json' });
  const options = {
    entryFile: 'openapi.json',
    readDocument: () => JSON.stringify({ post: {}, parameters }),
    onUnresolved: () => assert.fail('Expected a resolved Path Item'),
  };
  assert.deepEqual(
    compareOpenApi(previous, next, options).map(({ ruleId, file }) => [ruleId, file]),
    [
      ['api-required-input', 'path.json'],
      ['api-required-input', 'path.json'],
    ],
  );
});
