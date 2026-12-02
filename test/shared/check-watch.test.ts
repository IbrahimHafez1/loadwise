import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { tempDirectory, tempProject } from './temp-project.js';

const cli = path.resolve(import.meta.dirname, '../../bin/loadwise.js');

test('watch rejects Git change filters before checking for a Git repository', (context) => {
  const directory = tempDirectory(context, 'loadwise-watch-scope-');
  for (const scope of [['--staged'], ['--changed-since', 'HEAD'], ['--uncommitted']]) {
    const result = spawnSync(process.execPath, [cli, 'check', '--watch', '--only', 'a11y', ...scope], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, LOADWISE_AGENT: '0', LOADWISE_NO_CACHE: '1' },
      timeout: 10000,
      windowsHide: true,
    });
    assert.equal(result.status, 2, result.stderr || String(result.error));
    assert.match(result.stderr, /--watch cannot be combined with .*Git change filters/);
  }
});

test(
  'watch reports fresh configured workspace snapshots after a burst and an unlink',
  { timeout: 60000 },
  async (context) => {
    const page = 'packages/main/page.html';
    const cleanups: (() => void)[] = [];
    const root = tempProject(
      { after: (cleanup) => cleanups.push(cleanup) },
      {
        'package.json': '{"private":true,"workspaces":["packages/*"]}',
        'loadwise.config.json': '{"checkers":["a11y"]}',
        'packages/main/package.json': '{"name":"main"}',
        'packages/main/tsconfig.json': '{"files":["index.ts"]}',
        'packages/main/index.ts': 'export const main = true;',
        'packages/main/keep.html': '<p>Other page</p>',
        [page]: '<img src="photo.png">',
        'packages/other/package.json': '{"name":"other"}',
        'packages/other/tsconfig.json': '{"files":["index.ts"]}',
        'packages/other/index.ts': 'export const other = true;',
        'packages/other/page.html': '<img src="irrelevant.png">',
      },
    );
    const child = spawn(process.execPath, [cli, 'check', '--watch', '--json', '--workspace', 'main'], {
      cwd: root,
      env: { ...process.env, LOADWISE_AGENT: '0', LOADWISE_NO_CACHE: '1' },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true,
    });
    const exited = once(child, 'exit');
    context.after(async () => {
      if (child.connected) child.disconnect();
      await exited;
      for (const cleanup of cleanups) cleanup();
    });
    assert.ok(child.stdout && child.stderr);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      stderr += text;
    });
    const lines = readline.createInterface({ input: child.stdout });
    const stream = lines[Symbol.asyncIterator]();
    async function report() {
      const line = await stream.next();
      assert.equal(line.done, false, stderr);
      return JSON.parse(line.value);
    }
    assert.deepEqual(
      (await report()).accessibility.findings.map(({ file }: { file: string }) => file),
      [page],
    );
    const file = path.join(root, page);
    for (let revision = 0; revision < 6; revision++)
      fs.writeFileSync(file, `<img src="photo.png" alt="Revision ${revision}">`);
    assert.deepEqual((await report()).accessibility.findings, []);
    fs.writeFileSync(file, '<img src="photo.png">');
    assert.equal((await report()).accessibility.findings.length, 1);
    fs.unlinkSync(file);
    assert.deepEqual((await report()).accessibility.findings, []);
    fs.writeFileSync(path.join(root, 'loadwise.config.json'), '{"checkers":["maint"]}');
    const changedSelection = await report();
    assert.ok(changedSelection.maintainability, JSON.stringify(changedSelection));
    assert.equal(changedSelection.accessibility, undefined);
    fs.writeFileSync(path.join(root, 'loadwise.config.json'), '{"checkers":');
    assert.match((await report()).watchError, /without a JSON report/);
    fs.writeFileSync(path.join(root, 'loadwise.config.json'), '{"checkers":["a11y"]}');
    assert.deepEqual((await report()).accessibility.findings, []);
    child.disconnect();
    await exited;
    lines.close();
  },
);

test(
  'watch refreshes explicit config and baseline files inside ignored directories',
  { timeout: 60000 },
  async (context) => {
    const config = 'node_modules/shared/loadwise.config.json';
    const baseline = '.git/loadwise-baseline.json';
    const cleanups: (() => void)[] = [];
    const root = tempProject(
      { after: (cleanup) => cleanups.push(cleanup) },
      {
        [config]: '{"checkers":["a11y"]}',
        [baseline]: '{"version":1,"pillars":{}}',
        'page.html': '<img src="photo.png">',
      },
    );
    const child = spawn(
      process.execPath,
      [cli, 'check', '--watch', '--json', '--config', config, '--baseline', baseline],
      {
        cwd: root,
        env: { ...process.env, LOADWISE_AGENT: '0', LOADWISE_NO_CACHE: '1' },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        windowsHide: true,
      },
    );
    const exited = once(child, 'exit');
    context.after(async () => {
      if (child.connected) child.disconnect();
      await exited;
      for (const cleanup of cleanups) cleanup();
    });
    assert.ok(child.stdout && child.stderr);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      stderr += text;
    });
    const lines = readline.createInterface({ input: child.stdout });
    const snapshots = lines[Symbol.asyncIterator]();
    async function report() {
      const line = await snapshots.next();
      assert.equal(line.done, false, stderr);
      return JSON.parse(line.value);
    }

    assert.equal((await report()).accessibility.findings.length, 1);
    fs.writeFileSync(path.join(root, config), '{"checkers":');
    assert.match((await report()).watchError, /without a JSON report/);
    fs.writeFileSync(path.join(root, config), '{"checkers":["a11y"]}');
    assert.equal((await report()).accessibility.findings.length, 1);
    fs.writeFileSync(path.join(root, baseline), '{"version":');
    assert.equal((await report()).accessibility, null);
    fs.writeFileSync(path.join(root, baseline), '{"version":1,"pillars":{}}');
    assert.equal((await report()).accessibility.findings.length, 1);
    child.disconnect();
    await exited;
    lines.close();
  },
);
