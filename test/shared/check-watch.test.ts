import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { watchPrunedDirectory } from '../../lib/shared/check-watch-inputs.js';
import { stopProcessGroup } from '../../lib/shared/check-watch-process.js';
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

test('watch ignores its redirected stdout while still reporting source saves', { timeout: 60000 }, async (context) => {
  const cleanups: (() => void)[] = [];
  const root = tempProject({ after: (cleanup) => cleanups.push(cleanup) }, { 'page.html': '<img src="photo.png">' });
  const output = path.join(root, 'watch.ndjson');
  const outputFd = fs.openSync(output, 'w');
  const child = spawn(process.execPath, [cli, 'check', '--watch', '--json', '--only', 'a11y'], {
    cwd: root,
    env: { ...process.env, LOADWISE_AGENT: '0', LOADWISE_NO_CACHE: '1' },
    stdio: ['ignore', outputFd, 'ignore', 'ipc'],
    windowsHide: true,
  });
  fs.closeSync(outputFd);
  const exited = once(child, 'exit');
  context.after(async () => {
    if (child.connected) child.disconnect();
    await exited;
    for (const cleanup of cleanups) cleanup();
  });
  const lines = () => fs.readFileSync(output, 'utf8').split('\n').slice(0, -1);
  async function waitForReports(count: number) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const reports = lines();
      if (reports.length >= count) return reports.map((line) => JSON.parse(line));
      await delay(100);
    }
    assert.fail(`No snapshot ${count} received`);
  }

  const started = Date.now();
  assert.equal((await waitForReports(1))[0].accessibility.findings.length, 1);
  await delay(Math.max(2000, Date.now() - started + 1000));
  assert.equal(lines().length, 1, 'Writing stdout must not refresh the report');
  fs.writeFileSync(path.join(root, 'page.html'), '<img src="photo.png" alt="A photo">');
  assert.deepEqual((await waitForReports(2))[1].accessibility.findings, []);
});

test('watch notices in-place writes through a directory symlink', { timeout: 30000 }, async (context) => {
  const cleanups: (() => void)[] = [];
  const temp = { after: (cleanup: () => void) => cleanups.push(cleanup) };
  const root = tempProject(temp, { 'page.html': '<img src="photo.png">' });
  const external = tempProject(temp, { 'nested/config.json': '{"checkers":["a11y"]}' });
  const config = 'shared/nested/config.json';
  fs.symlinkSync(external, path.join(root, 'shared'), process.platform === 'win32' ? 'junction' : 'dir');
  const child = spawn(process.execPath, [cli, 'check', '--watch', '--json', '--config', config], {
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
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
  });
  const lines = readline.createInterface({ input: child.stdout });
  const snapshots = lines[Symbol.asyncIterator]();
  const initial = await snapshots.next();
  assert.equal(initial.done, false, stderr);
  assert.equal(JSON.parse(initial.value).accessibility.findings.length, 1);
  fs.writeFileSync(path.join(external, 'nested/config.json'), '{"checkers":');
  const updated = await snapshots.next();
  assert.equal(updated.done, false, stderr);
  assert.match(JSON.parse(updated.value).watchError, /without a JSON report/);
  child.disconnect();
  const [exitCode] = await exited;
  assert.equal(exitCode, 2);
  lines.close();
});

test(
  'pruned watcher registers ordinary directories including newly created ones',
  { timeout: 10000 },
  async (context) => {
    const root = tempProject(context, {
      'src/page.html': '<p>Page</p>',
      'src/node_modules/package/index.js': '',
      '.git/refs/head': '',
    });
    const watch = context.mock.method(fs, 'watch');
    const changed = new Set<string | null>();
    const watcher = watchPrunedDirectory(root, (file) => changed.add(file), assert.ifError);
    context.after(() => watcher.close());
    const watched = () => watch.mock.calls.map(({ arguments: [directory] }) => directory);
    assert.deepEqual(watched(), [root, path.join(root, 'src')]);
    const added = path.join(root, 'added');
    fs.mkdirSync(added);
    async function waitFor(predicate: () => boolean) {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (predicate()) return;
        await delay(25);
      }
      assert.fail('Expected directory watch event');
    }
    await waitFor(() => watched().includes(added));
    const page = path.join(added, 'page.html');
    fs.writeFileSync(page, '<p>Added page</p>');
    await waitFor(() => changed.has(page));
    assert.deepEqual(watched(), [root, path.join(root, 'src'), added]);
  },
);

test('process-group shutdown escalates while a descendant remains', { timeout: 10000 }, async (context) => {
  const processGroup = 4321;
  const signals: (NodeJS.Signals | number | undefined)[] = [];
  let groupAlive = true;
  context.mock.method(process, 'kill', (pid: number, signal?: NodeJS.Signals | number) => {
    assert.equal(pid, -processGroup);
    signals.push(signal);
    if (!groupAlive) throw Object.assign(new Error('Process group gone'), { code: 'ESRCH' });
    if (signal === 'SIGKILL') groupAlive = false;
    return true;
  });
  assert.equal(await stopProcessGroup(processGroup), true);
  assert.equal(signals[0], 'SIGTERM');
  assert.equal(signals.at(-2), 'SIGKILL');
  assert.equal(signals.at(-1), 0);
});

test('watch follows the implicit config linked after startup', { timeout: 30000 }, async (context) => {
  const cleanups: (() => void)[] = [];
  const temp = { after: (cleanup: () => void) => cleanups.push(cleanup) };
  const root = tempProject(temp, { 'page.html': '<img src="photo.png" alt="Preview">' });
  const external = tempProject(temp, { 'config.json': '{"checkers":["a11y"]}' });
  const target = path.join(external, 'config.json');
  const child = spawn(process.execPath, [cli, 'check', '--watch', '--json', '--only', 'a11y'], {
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
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
  });
  const lines = readline.createInterface({ input: child.stdout });
  const snapshots = lines[Symbol.asyncIterator]();
  async function report() {
    const line = await snapshots.next();
    assert.equal(line.done, false, stderr);
    return JSON.parse(line.value);
  }

  assert.deepEqual((await report()).accessibility.findings, []);
  try {
    fs.symlinkSync(target, path.join(root, 'loadwise.config.json'), 'file');
  } catch (error) {
    if (process.platform === 'win32' && error instanceof Error && 'code' in error && error.code === 'EPERM') {
      fs.linkSync(target, path.join(root, 'loadwise.config.json'));
    } else throw error;
  }
  assert.deepEqual((await report()).accessibility.findings, []);
  fs.writeFileSync(target, '{"checkers":');
  assert.match((await report()).watchError, /without a JSON report/);
  lines.close();
});
