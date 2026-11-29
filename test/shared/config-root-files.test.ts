import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { existingRootFiles } from '../../lib/shared/config-root-files.js';

test('a missing root file note stays on one line when either path has line breaks', (t) => {
  const printed = t.mock.method(console, 'error', () => {});
  const breaks = '\r\n-\r-\n-\u{85}-\u{2028}-\u{2029}';
  const escapedBreaks = ['\\r\\n', '\\r', '\\n', ...['0085', '2028', '2029'].map((code) => `\\u${code}`)].join('-');

  existingRootFiles(`tsconfig${breaks}.json`, [`missing${breaks}.ts`], () => false, new Set());

  assert.deepEqual(
    printed.mock.calls.map((call) => call.arguments),
    [
      [
        `Note: missing${escapedBreaks}.ts, listed in the "files" of ${path.resolve('tsconfig')}${escapedBreaks}.json, does not exist; checked the project without it.`,
      ],
    ],
  );
});
