import assert from 'node:assert/strict';
import test from 'node:test';
import { hashParts } from '../../../lib/shared/reporting/finding-id-hash.js';

test('hashParts keeps saved finding ids stable', () => {
  assert.equal(hashParts(['rule', 'src/a.ts', 'x()']), 'aa213b7d9115');
  assert.notEqual(hashParts(['ab', 'c']), hashParts(['a', 'bc']));
});
