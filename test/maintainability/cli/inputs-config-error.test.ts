import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scan } from '../../../lib/maintainability/scan.js';

test('maintainability scan reports a clean configuration error for malformed tsconfig.json on Windows', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-maint-cfg-'));
  try {
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{ invalid');
    fs.writeFileSync(path.join(dir, 'index.ts'), 'export const value = 1;\n');
    await assert.rejects(
      () =>
        scan(dir, {
          exclude: [],
          boundaries: [],
          placement: [],
          limits: { largeModuleLines: 600, largeClassMembers: 30, longParameterCount: 5 },
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^Invalid compiler configuration /);
        assert.doesNotMatch(error.message, /Debug Failure/);
        return true;
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
