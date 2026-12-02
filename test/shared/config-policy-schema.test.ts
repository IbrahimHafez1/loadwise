import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { loadPolicy } from '../../lib/maintainability/project.js';
import { validateQueryPolicy } from '../../lib/performance/query-loops/query-policy.js';
import { packagePath } from '../../lib/shared/package-root.js';
import { isRecord } from '../../lib/shared/system/is-record.js';

const schema: unknown = JSON.parse(fs.readFileSync(packagePath('schema/loadwise.config.schema.json'), 'utf8'));

function schemaRecord(value: unknown, ...keys: string[]): Record<string, unknown> {
  let current = value;
  for (const key of keys) {
    assert.ok(isRecord(current), 'Expected a schema object before ' + key);
    current = current[key];
  }
  assert.ok(isRecord(current), 'Expected a schema object at ' + keys.join('.'));
  return current;
}

test('packed parallelReads schema exposes and enforces the runtime group fields', () => {
  const groups = schemaRecord(schema, 'properties', 'performance', 'properties', 'parallelReads');
  assert.equal(groups.minItems, 1);
  const item = schemaRecord(groups, 'items');
  assert.equal(item.type, 'object');
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(Object.keys(schemaRecord(item, 'properties')).sort(), ['exports', 'from']);
  assert.ok(Array.isArray(item.required));
  assert.deepEqual([...item.required].sort(), ['exports', 'from']);
  const from = schemaRecord(item, 'properties', 'from');
  const names = schemaRecord(item, 'properties', 'exports');
  assert.equal(from.type, 'string');
  assert.equal(names.type, 'array');
  assert.equal(names.minItems, 2);
  assert.equal(names.uniqueItems, true);
  const name = schemaRecord(names, 'items');
  assert.equal(name.type, 'string');

  assert.ok(typeof from.pattern === 'string' && typeof name.pattern === 'string');
  const moduleName = new RegExp(from.pattern);
  const exportedName = new RegExp(name.pattern);
  const valid = { from: '@app/reads', exports: ['fetchUser', 'fetchPosts'] };
  assert.ok(moduleName.test(valid.from) && valid.exports.every((name) => exportedName.test(name)));
  assert.doesNotThrow(() => validateQueryPolicy({ parallelReads: [valid] }));
  assert.equal(moduleName.test('./reads'), false);
  assert.equal(exportedName.test('fetch-posts'), false);

  for (const groups of [
    [],
    [{ from: './reads', exports: valid.exports }],
    [{ from: valid.from, exports: ['fetchUser', 'fetch-posts'] }],
    [{ from: valid.from, exports: ['fetchUser', 'fetchUser'] }],
    [{ ...valid, exports: ['fetchUser'] }],
    [{ from: 42, exports: valid.exports }],
    [{ from: valid.from, exports: [true, 'fetchPosts'] }],
    [{ ...valid, extra: true }],
  ]) {
    assert.throws(() => validateQueryPolicy({ parallelReads: groups }), /parallelReads/);
  }
});

test('packed boundaries schema exposes and enforces the runtime folder fields', () => {
  const boundaries = schemaRecord(schema, 'properties', 'maintainability', 'properties', 'boundaries');
  assert.equal(boundaries.type, 'array');
  const item = schemaRecord(boundaries, 'items');
  assert.equal(item.type, 'object');
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(Object.keys(schemaRecord(item, 'properties')).sort(), ['disallow', 'from']);
  assert.ok(Array.isArray(item.required));
  assert.deepEqual([...item.required].sort(), ['disallow', 'from']);
  const from = schemaRecord(item, 'properties', 'from');
  const disallow = schemaRecord(item, 'properties', 'disallow');
  assert.equal(disallow.type, 'array');
  assert.equal(disallow.minItems, 1);
  assert.equal(from.$ref, '#/definitions/projectRelativeFolder');
  assert.equal(schemaRecord(disallow, 'items').$ref, from.$ref);

  const folder = schemaRecord(schema, 'definitions', 'projectRelativeFolder');
  assert.equal(folder.type, 'string');
  assert.ok(Array.isArray(folder.anyOf));
  const pathPatterns = folder.anyOf.map((entry: unknown) => {
    const { pattern, not } = schemaRecord(entry);
    assert.ok(typeof pattern === 'string');
    const accepted = new RegExp(pattern);
    if (not === undefined) return { accepted, excluded: undefined };
    const forbidden = schemaRecord(not).pattern;
    assert.ok(typeof forbidden === 'string');
    return { accepted, excluded: new RegExp(forbidden) };
  });
  const acceptedBySchema = (value: string) =>
    pathPatterns.some(({ accepted, excluded }) => accepted.test(value) && !excluded?.test(value));
  for (const value of ['src/domain', './src/http/', 'src\\http', '.', './.', 'src\n', 'src\n/child']) {
    assert.equal(acceptedBySchema(value), true, value);
    assert.doesNotThrow(() => loadPolicy(undefined, { boundaries: [{ from: value, disallow: [value] }] }));
  }
  for (const value of [
    '',
    '/outside',
    'C:\\outside',
    '../outside',
    'src/../other',
    'src//other',
    './',
    'a\0b',
    'src\n/',
    'src\u2028\\',
  ]) {
    assert.equal(acceptedBySchema(value), false, value);
    assert.throws(() => loadPolicy(undefined, { boundaries: [{ from: value, disallow: [value] }] }), /relative path/);
  }

  const example = [{ from: 'src/domain', disallow: ['src/http'] }];
  assert.deepEqual(loadPolicy(undefined, { boundaries: example }).boundaries, example);
  assert.deepEqual(loadPolicy(undefined, { boundaries: [] }).boundaries, []);
  for (const rule of [
    { from: false, disallow: ['src/http'] },
    { from: 'src/domain', disallow: 'src/http' },
    { from: 'src/domain', disallow: [] },
    { from: 'src/domain', disallow: [false] },
    { from: 'src/domain', disallow: ['src/http'], extra: true },
  ]) {
    assert.throws(() => loadPolicy(undefined, { boundaries: [rule] }));
  }
});
