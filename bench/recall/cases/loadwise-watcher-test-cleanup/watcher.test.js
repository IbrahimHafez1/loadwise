import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';

test('starts the watcher', async () => {
  const watcher = spawn(process.execPath, ['watcher.cjs'], { stdio: 'pipe' });
  await once(watcher.stdout, 'data');
  watcher.kill();
});
