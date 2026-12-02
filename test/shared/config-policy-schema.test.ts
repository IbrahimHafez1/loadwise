import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { loadPolicy } from '../../lib/maintainability/project.js';
import { validateQueryPolicy } from '../../lib/performance/query-loops/query-policy.js';
import { packagePath } from '../../lib/shared/package-root.js';

const schema = JSON.parse(fs.readFileSync(packagePath('schema/loadwise.config.schema.json'), 'utf8'));

test('packed parallelReads schema exposes and enforces the runtime group fields', () => {
  const groups = schema.properties.performance.properties.parallelReads;
  assert.equal(groups.minItems, 1);
  const item = groups.items;
  assert.equal(item.type, 'object');
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(Object.keys(item.properties).sort(), ['exports', 'from']);
  assert.deepEqual([...item.required].sort(), ['exports', 'from']);
  const { from, exports: names } = item.properties;
  assert.equal(from.type, 'string');
  assert.equal(names.type, 'array');
  assert.equal(names.minItems, 2);
  assert.equal(names.uniqueItems, true);
  assert.equal(names.items.type, 'string');

  const moduleName = new RegExp(from.pattern);
  const exportedName = new RegExp(names.items.pattern);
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
  const boundaries = schema.properties.maintainability.properties.boundaries;
  assert.equal(boundaries.type, 'array');
  const item = boundaries.items;
  assert.equal(item.type, 'object');
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(Object.keys(item.properties).sort(), ['disallow', 'from']);
  assert.deepEqual([...item.required].sort(), ['disallow', 'from']);
  const { from, disallow } = item.properties;
  assert.equal(disallow.type, 'array');
  assert.equal(disallow.minItems, 1);
  assert.equal(from.$ref, '#/definitions/projectRelativeFolder');
  assert.equal(disallow.items.$ref, from.$ref);

  const folder = schema.definitions.projectRelativeFolder;
  assert.equal(folder.type, 'string');
  const pathPatterns = folder.anyOf.map(({ pattern, not }: { pattern: string; not?: { pattern: string } }) => ({
    accepted: new RegExp(pattern),
    excluded: not ? new RegExp(not.pattern) : undefined,
  }));
  const acceptedBySchema = (value: string) =>
    pathPatterns.some(({ accepted, excluded }) => accepted.test(value) && !excluded?.test(value));
  for (const value of ['src/domain', './src/http/', 'src\\http', '.', './.']) {
    assert.equal(acceptedBySchema(value), true, value);
    assert.doesNotThrow(() => loadPolicy(undefined, { boundaries: [{ from: value, disallow: [value] }] }));
  }
  for (const value of ['', '/outside', 'C:\\outside', '../outside', 'src/../other', 'src//other', './', 'a\0b']) {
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
