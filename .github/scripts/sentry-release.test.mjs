import assert from 'node:assert/strict';
import test from 'node:test';
import { identifyRelease } from './sentry-release.mjs';

const manifest = { name: 'loadwise', version: '1.0.1-beta.1' };
const tag = 'v' + manifest.version;
const published = {
  name: manifest.name,
  versions: {
    '0.9.0': { gitHead: 'ancestor' },
    '1.0.0': { gitHead: 'sibling' },
    [manifest.version]: { gitHead: 'head' },
  },
};
const tags = new Map([
  ['v0.9.0', 'ancestor'],
  ['v1.0.0', 'sibling'],
  ['v1.0.0-rc', 'unpublished'],
  [tag, 'head'],
]);
const ancestry = ['head', 'unpublished', 'ancestor'];

test('Sentry release matches the published package and uses its nearest published ancestor', () => {
  assert.deepEqual(identifyRelease(manifest, published, tag, 'head', tags, ancestry), {
    release: 'loadwise@1.0.1-beta.1',
    commit: 'head',
    previous: 'ancestor',
  });
  assert.equal(identifyRelease(manifest, published, tag, 'head', tags, ['head']).previous, undefined);
});

test('a missing npm publication, tag mismatch or different published commit blocks association', () => {
  assert.throws(
    () => identifyRelease(manifest, { ...published, versions: {} }, tag, 'head', tags, ancestry),
    /public npm version/,
  );
  assert.throws(() => identifyRelease(manifest, published, 'v0', 'head', tags, ancestry), /tag and commit/);
  const moved = new Map(tags).set(tag, 'different');
  assert.throws(() => identifyRelease(manifest, published, tag, 'different', moved, ancestry), /public npm version/);
});
