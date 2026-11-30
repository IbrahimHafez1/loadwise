// Runs the test suite: `npm test` and each CI shard share this one list of test files.
// Usage: node dist/scripts/run-tests.js [node --test options ...], for example --test-shard=1/3. The options go before
// the files because node --test ignores options that follow them.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { testFiles } from './test-files.js';

function currentTests(glob: string): string[] {
  const sourceGlob = glob.slice('dist/'.length).replace(/\.js$/, '.ts');
  const expected = fs.globSync(sourceGlob).map((source) => path.join('dist', source.replace(/\.ts$/, '.js')));
  if (expected.length === 0) throw new Error(`No test sources match ${sourceGlob}`);

  const compiled = new Set(fs.globSync(glob).map((file) => path.normalize(file)));
  for (const file of expected) {
    if (!compiled.has(file)) throw new Error(`Missing compiled test ${file}. Run npm run build.`);
  }
  // Keep Node's compact glob on clean builds. An incremental build can leave output for deleted or moved sources.
  return compiled.size === expected.length ? [glob] : expected.sort();
}

// A linked runner can also run against a compiled-only tree.
const selectedTests = fs.existsSync('test/manual-session.ts') ? testFiles.flatMap(currentTests) : testFiles;
const run = spawnSync(
  process.execPath,
  [
    '--import',
    './dist/test/manual-session.js',
    '--test',
    '--test-concurrency=8',
    ...process.argv.slice(2),
    ...selectedTests,
  ],
  { stdio: 'inherit' },
);
process.exitCode = run.status ?? 1;
