import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { normalizeSlashes, relativePosix, toPosixPath } from '../../../lib/shared/system/posix-path.js';

test('toPosixPath turns Windows separators into slashes', () => {
  assert.equal(toPosixPath('src\\api\\users.ts', path.win32), 'src/api/users.ts');
  assert.equal(toPosixPath('C:\\repo\\a.ts', path.win32), 'C:/repo/a.ts');
});

test('toPosixPath keeps a backslash on POSIX, where it is a legal filename character', () => {
  assert.equal(toPosixPath('src/odd\\name.ts', path.posix), 'src/odd\\name.ts');
  assert.equal(toPosixPath('src/api/users.ts', path.posix), 'src/api/users.ts');
});

test('toPosixPath defaults to the platform separator', () => {
  assert.equal(toPosixPath(['src', 'api', 'users.ts'].join(path.sep)), 'src/api/users.ts');
});

test('relativePosix is path.relative with slash separators', () => {
  assert.equal(relativePosix('C:\\repo', 'C:\\repo\\src\\a.ts', path.win32), 'src/a.ts');
  assert.equal(relativePosix('C:\\repo\\src', 'C:\\repo\\lib\\b.ts', path.win32), '../lib/b.ts');
  assert.equal(relativePosix('/repo', '/repo/src/a.ts', path.posix), 'src/a.ts');
  assert.equal(relativePosix('/repo', '/repo', path.posix), '');
  assert.equal(relativePosix('/repo', '/repo/odd\\name.ts', path.posix), 'odd\\name.ts');
});

test('normalizeSlashes converts every backslash on any platform', () => {
  assert.equal(normalizeSlashes('C:\\repo\\src/mixed\\a.ts'), 'C:/repo/src/mixed/a.ts');
  assert.equal(normalizeSlashes('packages\\*\\src'), 'packages/*/src');
  assert.equal(normalizeSlashes('already/posix'), 'already/posix');
});
