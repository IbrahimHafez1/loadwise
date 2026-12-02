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
const options = { manifest, published, tag, head: 'head', tags, ancestors: ['head', 'unpublished', 'ancestor'] };

test('Sentry release matches the published package and uses its nearest published ancestor', () => {
  assert.deepEqual(identifyRelease(options), {
    release: 'loadwise@1.0.1-beta.1',
    commit: 'head',
    previous: 'ancestor',
  });
  assert.equal(identifyRelease({ ...options, ancestors: ['head'] }).previous, undefined);
});

test('a missing npm publication, tag mismatch or different published commit blocks association', () => {
  assert.throws(() => identifyRelease({ ...options, published: { ...published, versions: {} } }), /public npm version/);
  assert.throws(() => identifyRelease({ ...options, tag: 'v0' }), /tag and commit/);
  const moved = new Map(tags).set(tag, 'different');
  assert.throws(() => identifyRelease({ ...options, head: 'different', tags: moved }), /public npm version/);
});

test('staged packages without gitHead require the verified commit and matching integrity', () => {
  const integrity = 'sha512-verified';
  const staged = {
    ...published,
    versions: { ...published.versions, [manifest.version]: { dist: { integrity } } },
  };
  const verified = { ...options, published: staged, verifiedCommit: 'head', verifiedIntegrity: integrity };
  assert.equal(identifyRelease(verified).commit, 'head');
  assert.throws(() => identifyRelease({ ...verified, verifiedCommit: 'different' }), /public npm version/);
  assert.throws(() => identifyRelease({ ...verified, verifiedIntegrity: 'sha512-different' }), /public npm version/);
  assert.throws(() => identifyRelease({ ...options, published: staged }), /public npm version/);
  staged.versions[manifest.version].gitHead = 'different';
  assert.throws(() => identifyRelease(verified), /public npm version/);
});
