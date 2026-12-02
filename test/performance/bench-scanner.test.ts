import assert from 'node:assert/strict';
import test from 'node:test';
import { measureModuleLoad } from '../../bench/scanner.js';

test('measureModuleLoad measures dynamic dependency loading and initialization duration', async () => {
  const { moduleLoadMs } = await measureModuleLoad(async () => {
    await new Promise((resolve) => setTimeout(resolve, 35));
    return {
      typescriptVersion: 'test',
      withProgram: () => {
        throw new Error('unused');
      },
      analyzeFile: () => [],
      benchmarkLarge: () => {},
      ensureLoaded: async () => {},
    };
  });
  assert.ok(moduleLoadMs >= 25, `expected moduleLoadMs >= 25, got ${moduleLoadMs}`);
});
