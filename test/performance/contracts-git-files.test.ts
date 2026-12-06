import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import childProcess, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { tempDirectory } from '../shared/temp-project.js';
import { readAtBase, readManyAtBase } from '../../lib/performance/contracts/git-files.js';

function git(root: string, ...args: string[]) {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, stdio: 'ignore' });
}

test('batched base reads match one git show per file, including multi-byte text and missing files', (context) => {
  const root = tempDirectory(context, 'loadwise-git-files-');
  git(root, 'init', '-q');
  const files: Record<string, string> = {
    'src/ascii.ts': 'export const plain = 1;\n',
    'src/unicode.ts': "export const greeting = 'مرحبا \\u0041 — ✓';\n",
    'src/empty.ts': '',
  };
  // More files than one batch holds, so the chunk boundary is crossed.
  for (let index = 0; index < 70; index++)
    files[`src/many/file-${index}.ts`] = `export const value${index} = ${index};\n`;
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  fs.mkdirSync(path.join(root, 'src/tree'));
  fs.writeFileSync(path.join(root, 'src/tree/inner.ts'), 'export {};\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'base');

  const requested = [...Object.keys(files), 'src/absent.ts', 'src/tree'];
  // A file the batch reports missing is answered there; only the tree entry falls back to `git show`.
  const shown: string[] = [];
  const originalSpawn = childProcess.spawnSync;
  const spawns = context.mock.method(childProcess, 'spawnSync', (...call: Parameters<typeof originalSpawn>) => {
    const [command, args] = call;
    if (command === 'git' && Array.isArray(args) && args[0] === 'show') shown.push(String(args[1]));
    return originalSpawn(...call);
  });
  syncBuiltinESMExports();
  let batched: Map<string, string | null>;
  try {
    batched = new Map(readManyAtBase('HEAD', requested, root));
  } finally {
    spawns.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(shown, ['HEAD:./src/tree']);
  assert.deepEqual([...batched.keys()], requested);
  for (const file of requested) assert.equal(batched.get(file), readAtBase('HEAD', file, root), file);
  assert.equal(batched.get('src/unicode.ts'), files['src/unicode.ts']);
  assert.equal(batched.get('src/absent.ts'), null);
});
