import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { relativeToBase } from '../../lib/shared/project-root.js';

test('a missing file under a symlinked root stays relative to the resolved base', (context) => {
  // Mirrors macOS, where /var/folders is a link to /private/var/folders.
  const linked = path.resolve('/linked-temp');
  const real = path.resolve('/private/linked-temp');
  const existing = new Set([linked, path.join(linked, 'policy'), path.join(linked, 'apps', 'web')]);
  context.mock.method(fs.realpathSync, 'native', (target: fs.PathLike) => {
    const requested = String(target);
    if (!existing.has(requested)) throw Object.assign(new Error('missing ' + requested), { code: 'ENOENT' });
    return real + requested.slice(linked.length);
  });
  const file = path.join(linked, 'apps', 'web', 'ignored', 'generated.ts');
  assert.equal(relativeToBase(path.join(linked, 'policy'), file), '../apps/web/ignored/generated.ts');
});
