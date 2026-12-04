import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileKey } from '../../../lib/shared/system/file-key.js';

test('fileKey resolves the path and ignores case only on Windows', () => {
  const resolved = path.resolve('Src', 'App.ts');
  const expected = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  assert.equal(fileKey(path.join('Src', '.', 'App.ts')), expected);
});
