import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createProjectCheckerReader } from '../../lib/editor/project-policy.js';
import { createScanSession } from '../../lib/editor/scan-session.js';
import { tempProject } from '../shared/temp-project.js';

test('a cancelled policy read does not delay a scan with project checkers disabled', async (context) => {
  const root = tempProject(context, { 'loadwise.config.json': '{"checkers":["sec"]}' });
  const filename = path.join(root, 'loadwise.config.json');
  const open = fs.open;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const opens = context.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    const file = await open(...args);
    if (args[0] !== filename) return file;
    const close = file.close.bind(file);
    context.mock.method(file, 'close', async () => {
      await close();
      closed.resolve();
    });
    entered.resolve();
    await release.promise;
    return file;
  });
  // Model a workspace without source files so the followup has no unrelated asynchronous I/O.
  context.mock.method(fs, 'access', async () => {
    throw new Error('No project configuration');
  });
  context.mock.method(fs, 'readdir', async () => []);
  let useProjectCheckers = true;
  const scan = createScanSession({
    root,
    name: 'policy fixture',
    defaultCli: '',
    settings: () => ({ enabled: true, project: '', cli: '', severity: 'default', codeLens: true, useProjectCheckers }),
    log() {},
    logError(message) {
      assert.fail(message);
    },
    onReports() {},
    onStatus() {},
  });
  const stale = scan.scanNow();
  await entered.promise;
  useProjectCheckers = false;
  const followup = scan.scanNow();
  let followupFinished = false;
  void followup.then(
    () => {
      followupFinished = true;
    },
    () => {},
  );
  try {
    // Drain the scan's resolved promises while the obsolete file open remains blocked.
    await setImmediate();
    assert.ok(followupFinished, 'the new scan waited for obsolete policy I/O');
    assert.equal(opens.mock.calls.filter(({ arguments: [file] }) => file === filename).length, 1);
  } finally {
    release.resolve();
    await Promise.all([closed.promise, stale, followup]);
    scan.dispose();
  }
});

test('a second opted-in scan waits for the cancelled file request and reads fresh settings', async (context) => {
  const root = tempProject(context, { 'loadwise.config.json': '{"checkers":["sec"]}' });
  const filename = path.join(root, 'loadwise.config.json');
  const open = fs.open;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let requests = 0;
  context.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    const file = await open(...args);
    if (args[0] === filename && ++requests === 1) {
      entered.resolve();
      await release.promise;
    }
    return file;
  });
  const reader = createProjectCheckerReader(root);
  const controller = new AbortController();
  const first = reader(controller.signal);
  await entered.promise;
  controller.abort();
  const followup = reader(new AbortController().signal);
  try {
    await assert.rejects(first, { name: 'AbortError' });
    await setImmediate();
    assert.equal(requests, 1);
    await fs.writeFile(filename, '{"checkers":["maint"]}');
  } finally {
    release.resolve();
    await followup;
  }
  assert.deepEqual(await followup, ['maint']);
  assert.equal(requests, 2);
});

test('manual scans recheck readiness at the queued start', async (context) => {
  const root = tempProject(context, {});
  let reads = 0;
  let ready = true;
  const scan = createScanSession({
    root,
    name: 'queued settings fixture',
    defaultCli: '',
    settings() {
      reads++;
      return { enabled: false, project: '', cli: '', severity: 'default', codeLens: true, useProjectCheckers: false };
    },
    log() {},
    logError(message) {
      assert.fail(message);
    },
    onReports() {},
    onStatus() {},
  });
  context.after(() => scan.dispose());
  const pending = scan.scanNow(() => ready);
  ready = false;
  assert.equal(await pending, false);
  assert.equal(reads, 0);
  ready = true;
  assert.equal(await scan.scanNow(() => ready), true);
  assert.equal(reads, 1);
});
