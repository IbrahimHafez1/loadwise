import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createScanSession } from '../../lib/editor/scan-session.js';
import { tempProject } from '../shared/temp-project.js';

for (const invalidated of [false, true]) {
  const description = invalidated
    ? 'a file-set change invalidates a pending workspace probe'
    : 'repeated ordinary saves reuse a pending workspace probe';
  test(description, async (context) => {
    const root = tempProject(context, {});
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const expectedScans = invalidated ? 2 : 3;
    context.mock.timers.enable({ apis: ['setTimeout'] });
    context.mock.method(fs, 'access', async () => {
      throw new Error('No project configuration');
    });
    let reads = 0;
    context.mock.method(fs, 'readdir', async () => {
      if (++reads === 1) {
        entered.resolve();
        await release.promise;
      }
      return [];
    });
    let scanCount = 0;
    const scan = createScanSession({
      root,
      name: 'workspace probe fixture',
      defaultCli: '',
      settings() {
        scanCount++;
        return { enabled: true, project: '', cli: '', severity: 'default', codeLens: true, useProjectCheckers: false };
      },
      log() {},
      logError(message) {
        assert.fail(message);
      },
      onReports() {},
      onStatus() {
        if (scanCount === expectedScans && !scan.isScanning()) finished.resolve();
      },
    });
    try {
      scan.schedule({ savedSource: 'orders.ts' });
      context.mock.timers.runAll();
      await entered.promise;
      for (let expectedScan = 2; expectedScan <= expectedScans; expectedScan++) {
        scan.schedule({ savedSource: 'orders.ts', filesAddedOrRemoved: invalidated });
        context.mock.timers.runAll();
        await setImmediate();
        assert.equal(scanCount, expectedScan, 'a new scan starts while the old directory read is blocked');
        assert.equal(reads, invalidated ? 2 : 1);
      }
      if (invalidated) assert.equal(scan.isScanning(), false, 'the replacement probe finished independently');
      release.resolve();
      await finished.promise;
    } finally {
      scan.dispose();
      release.resolve();
    }
  });
}
