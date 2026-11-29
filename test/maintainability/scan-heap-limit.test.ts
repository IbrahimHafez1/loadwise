import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { tempDirectory, tempProject } from '../shared/temp-project.js';

const modestHeapOption = '--max-old-space-size=192';
const childTimeoutMilliseconds = 60_000;
const libraryUrl = pathToFileURL(path.resolve(import.meta.dirname, '../../lib/maintainability/')).href;

// The heap flag is process-wide, so the scan runs in its own process to leave the test runner alone.
// It is a file rather than `-e` source because the scan workers would inherit `--input-type`.
const scanBetweenProbes = `
  import { once } from 'node:events';
  import os from 'node:os';
  import { Worker } from 'node:worker_threads';

  // The scan keeps one processor for the main thread, so three allow parallel work on any machine.
  os.availableParallelism = () => 3;
  const { scan } = await import(process.argv[2] + '/scan.js');
  const { loadPolicy } = await import(process.argv[2] + '/project.js');

  async function workerHeapLimit() {
    const probe = "const { parentPort } = require('node:worker_threads');"
      + "parentPort.postMessage(require('node:v8').getHeapStatistics().heap_size_limit);";
    const [limit] = await once(new Worker(probe, { eval: true }), 'message');
    return limit;
  }

  const before = await workerHeapLimit();
  let scanThreads = 0;
  const countThread = () => (scanThreads += 1);
  process.on('worker', countThread);
  const { scannedFiles } = await scan(process.cwd(), loadPolicy(), { parallelFrom: 1 });
  process.off('worker', countThread);
  const after = await workerHeapLimit();
  console.log(JSON.stringify({ before, after, scanThreads, scannedFiles }));
`;

test('a parallel scan keeps the heap limit the caller chose for later workers', (context) => {
  const root = tempProject(
    context,
    { 'index.ts': "export { value } from './value.js';\n", 'value.ts': 'export const value = 1;\n' },
    { prefix: 'loadwise-scan-heap-' },
  );
  // The helper lives outside the project so the scan does not count it.
  const helper = path.join(tempDirectory(context, 'loadwise-scan-heap-helper-'), 'scan-between-probes.mjs');
  fs.writeFileSync(helper, scanBetweenProbes);

  const run = spawnSync(process.execPath, [modestHeapOption, helper, libraryUrl], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: childTimeoutMilliseconds,
    // An inherited heap option would compete with the one under test.
    env: { ...process.env, NODE_OPTIONS: '' },
  });
  assert.equal(run.status, 0, run.error?.message ?? run.stderr);

  const { before, after, scanThreads, scannedFiles } = JSON.parse(run.stdout);
  assert.ok(scanThreads >= 1, 'the scan started no worker threads');
  assert.equal(scannedFiles, 2);
  assert.equal(after, before);
});
