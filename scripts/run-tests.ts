// Runs the test suite: `npm test` and each CI shard share this one list of test files.
// Usage: node dist/scripts/run-tests.js [node --test options ...], for example --test-shard=1/3. The options go before
// the files because node --test ignores options that follow them.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { testFiles } from './test-files.js';

function currentTests(glob: string, expand: boolean): string[] {
  const sourceGlob = glob.slice('dist/'.length).replace(/\.js$/, '.ts');
  const expected = fs.globSync(sourceGlob).map((source) => path.join('dist', source.replace(/\.ts$/, '.js')));
  if (expected.length === 0) throw new Error(`No test sources match ${sourceGlob}`);

  const compiled = new Set(fs.globSync(glob).map((file) => path.normalize(file)));
  for (const file of expected) {
    if (!compiled.has(file)) throw new Error(`Missing compiled test ${file}. Run npm run build.`);
  }
  // Keep Node's compact glob on clean builds. An incremental build can leave output for deleted or moved sources.
  return !expand && compiled.size === expected.length ? [glob] : expected.sort();
}

const options = process.argv.slice(2);
const shardOption = options.find((option) => option.startsWith('--ci-shard='));
// A linked runner can also run against a compiled-only tree.
const selectedTests = fs.existsSync('test/manual-session.ts')
  ? testFiles.flatMap((glob) => currentTests(glob, Boolean(shardOption)))
  : shardOption
    ? fs.globSync(testFiles)
    : testFiles;

function ciShard(files: readonly string[], option: string): string[] {
  const match = /^--ci-shard=([1-9]\d*)\/([1-9]\d*)$/.exec(option);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || index > count) {
    throw new Error('Expected --ci-shard=I/N with 1 <= I <= N.');
  }
  // Node's sorted round-robin assignment repeatedly groups expensive suites together. Hashing the
  // suite name spreads them out, and adding a file preserves every existing suite's assignment.
  return files.filter((file) => {
    const name = path.relative('dist/test', file).split(path.sep).join('/').slice(0, -'.test.js'.length);
    const bucket = createHash('sha256').update(name).digest().readUInt32BE() % count;
    return bucket === index - 1;
  });
}

const files = shardOption ? ciShard(selectedTests, shardOption) : selectedTests;
// Node treats an empty file list as automatic discovery.
if (files.length) {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      './dist/test/manual-session.js',
      '--test',
      '--test-concurrency=8',
      ...options.filter((option) => option !== shardOption),
      ...files,
    ],
    { stdio: 'inherit' },
  );
  process.exitCode = run.status ?? 1;
}
