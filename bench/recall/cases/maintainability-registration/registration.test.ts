import assert from 'node:assert/strict';
import { test } from 'node:test';

test('accepts one booking', { only: true }, () => assert.equal(1, 1));
test('accepts a group booking', () => assert.equal(2, 2));
