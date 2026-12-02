import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./release-fragments.mjs', import.meta.url));

test('release verification skips the fragments README and rejects unfolded fragments', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-release-fragments-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const changes = path.join(root, 'changes');
  fs.mkdirSync(changes);
  const check = () => spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
  assert.equal(check().status, 0);
  fs.writeFileSync(path.join(changes, 'README.md'), '# Guide\n');
  assert.equal(check().status, 0);
  fs.writeFileSync(path.join(changes, 'pending.md'), '---\nsection: Fixed\n---\nPending fix.\n');
  const rejected = check();
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /pending\.md/);
  assert.match(rejected.stderr, /npm run changelog/);
});
