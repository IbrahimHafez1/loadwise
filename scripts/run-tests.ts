// Runs the test suite: `npm test` and each CI shard share this one list of test files.
// Usage: node dist/scripts/run-tests.js [node --test options ...], for example --test-shard=1/3. The options go before
// the files because node --test ignores options that follow them.

import { spawnSync } from 'node:child_process';
import path from 'node:path';

const testFiles = [
  'dist/test/performance/*.test.js',
  'dist/test/performance/*/*.test.js',
  'dist/test/maintainability/*.test.js',
  'dist/test/maintainability/*/*.test.js',
  'dist/test/reliability/*.test.js',
  'dist/test/security/*.test.js',
  'dist/test/accessibility/*.test.js',
  'dist/test/shared/*.test.js',
  'dist/test/shared/*/*.test.js',
  'dist/test/plugin/*.test.js',
  'dist/test/editor/*.test.js',
];

function main() {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      './dist/test/manual-session.js',
      '--test',
      '--test-concurrency=8',
      ...process.argv.slice(2),
      ...testFiles,
    ],
    { stdio: 'inherit' },
  );
  return run.status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) process.exitCode = main();

export { testFiles };
