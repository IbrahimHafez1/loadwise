import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projectCli } from '../project-cli.js';

async function installFixture(root, overrides = {}) {
  const directory = path.join(root, 'node_modules', 'loadwise');
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, 'package.json'),
    JSON.stringify({
      name: 'loadwise',
      version: '0.6.1',
      bin: { loadwise: 'checker.js' },
      ...overrides,
    }),
  );
  const checker = path.join(directory, 'checker.js');
  await writeFile(checker, '');
  return checker;
}

test('selects the nearest compatible project installation, including hoisted dependencies', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'loadwise-project-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const nested = path.join(root, 'packages', 'app');
  await mkdir(nested, { recursive: true });
  assert.equal(await projectCli(nested), undefined);
  const hoisted = await installFixture(root);
  assert.equal(await projectCli(nested), hoisted);
  const local = await installFixture(nested);
  assert.equal(await projectCli(nested), local);

  for (const overrides of [{ version: '0.5.1' }, { engines: { node: '>999' } }, { bin: { loadwise: 'missing.js' } }]) {
    await installFixture(nested, overrides);
    assert.equal(await projectCli(nested), undefined);
  }
});
