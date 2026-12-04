import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempDirectory } from '../shared/temp-project.js';
import { batchRoots, packageDirectoryFinder, planConfigBatches } from '../../lib/performance/program-batches.js';
import { analyzeSources } from '../../lib/performance/projects.js';
import type { SourceAnalyzer } from '../../lib/performance/types/source-analyzer.js';

const sizes: Record<string, number> = {
  '/repo/a/one.ts': 10,
  '/repo/a/two.ts': 10,
  '/repo/b/one.ts': 10,
  '/repo/b/two.ts': 10,
  '/repo/c/one.ts': 30,
};
const packageOf = (file: string) => path.posix.dirname(file);
const plan = (inputs: string[], limit: number, retainedBytes = 0) =>
  planConfigBatches({
    roots: inputs,
    inputs,
    allInputs: new Set(inputs),
    configName: 'tsconfig.json',
    packageOf,
    readFile: () => undefined,
    sizeOf: (file) => sizes[file] ?? 0,
    limit,
    retainedBytes,
  }).batches;

test('input under the threshold stays one batch in its original order', () => {
  const inputs = ['/repo/b/two.ts', '/repo/a/one.ts'];
  assert.deepEqual(plan(inputs, 1000), [inputs]);
});

test('batches keep a package together and come out sorted', () => {
  const inputs = Object.keys(sizes).reverse();
  assert.deepEqual(plan(inputs, 20), [
    ['/repo/a/one.ts', '/repo/a/two.ts'],
    ['/repo/b/one.ts', '/repo/b/two.ts'],
    ['/repo/c/one.ts'],
  ]);
});

test('a package larger than the limit is cut along its sorted files, and planning is deterministic', () => {
  const inputs = ['/repo/a/two.ts', '/repo/a/one.ts', '/repo/b/one.ts'];
  const first = plan(inputs, 15);
  assert.deepEqual(first, [['/repo/a/one.ts'], ['/repo/a/two.ts'], ['/repo/b/one.ts']]);
  assert.deepEqual(plan([...inputs].reverse(), 15), first);
});

test('batch roots keep non-input roots and only the batch inputs', () => {
  const roots = ['/x/types.d.ts', '/x/a.ts', '/x/b.ts'];
  assert.deepEqual(batchRoots(roots, new Set(['/x/a.ts', '/x/b.ts']), new Set(['/x/b.ts'])), [
    '/x/types.d.ts',
    '/x/b.ts',
  ]);
});

test('the nearest package.json directory owns a file', (context) => {
  const root = tempDirectory(context, 'loadwise-batch-pkg-');
  fs.mkdirSync(path.join(root, 'pkg', 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pkg', 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  const find = packageDirectoryFinder(fs.existsSync);
  assert.equal(find(path.join(root, 'pkg', 'src', 'a.ts')), path.join(root, 'pkg'));
  assert.equal(find(path.join(root, 'top.ts')), root);
});

function writeProject(root: string) {
  const loop = (name: string) =>
    `export declare const pool: {query(sql: string): Promise<void>};\n` +
    `export async function ${name}(ids: number[]) { for (const id of ids) await pool.query(String(id)); }\n`;
  for (const name of ['alpha', 'beta']) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'package.json'), '{}');
    fs.writeFileSync(path.join(root, name, 'load.ts'), loop(name));
  }
  fs.writeFileSync(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', skipLibCheck: true, types: [] } }),
  );
}

// One finding per file keeps the comparison independent of any rule's behaviour.
const flagEveryFile: SourceAnalyzer = {
  pillar: 'security',
  analyzeFile: (_program, source) => [
    { file: source.fileName, line: 1, column: 1, ruleId: 'test-flag', message: 'flag' },
  ],
};

function withBatchLimit<T>(limit: string | undefined, run: () => T): T {
  const previous = process.env.LOADWISE_BATCH_SOURCE_BYTES;
  if (limit === undefined) delete process.env.LOADWISE_BATCH_SOURCE_BYTES;
  else process.env.LOADWISE_BATCH_SOURCE_BYTES = limit;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.LOADWISE_BATCH_SOURCE_BYTES;
    else process.env.LOADWISE_BATCH_SOURCE_BYTES = previous;
  }
}

test('a small project is analysed whole and carries no batch note', (context) => {
  const root = tempDirectory(context, 'loadwise-batch-small-');
  writeProject(root);
  const project = path.join(root, 'tsconfig.json');
  const result = withBatchLimit(undefined, () => analyzeSources({ project, files: [], analyzers: [flagEveryFile] }));
  assert.equal(result.batchedConfigs, undefined);
  assert.equal(result.scannedFiles, 2);
});

test('a forced low threshold batches the config, notes it and keeps the findings', (context) => {
  const root = tempDirectory(context, 'loadwise-batch-forced-');
  writeProject(root);
  const project = path.join(root, 'tsconfig.json');
  const whole = withBatchLimit(undefined, () => analyzeSources({ project, files: [], analyzers: [flagEveryFile] }));
  const notes: string[] = [];
  const error = console.error;
  console.error = (message?: unknown) => void notes.push(String(message));
  context.after(() => (console.error = error));
  const batched = withBatchLimit('50', () => analyzeSources({ project, files: [], analyzers: [flagEveryFile] }));
  console.error = error;

  assert.equal(batched.batchedConfigs?.length, 1);
  assert.equal(batched.batchedConfigs?.[0].batches, 2);
  assert.ok(notes.some((line) => /analysed in 2 batches to fit memory; cross-file findings/.test(line)));
  assert.equal(batched.scannedFiles, whole.scannedFiles);
  assert.deepEqual(batched.findings, whole.findings);
  assert.ok(whole.findings.length > 0);
});

test('planBatches accounts for retainedBytes and splits inputs to stay within the budget', () => {
  const inputs = ['/repo/a/one.ts', '/repo/b/one.ts'];
  assert.deepEqual(plan(inputs, 25, 15), [['/repo/a/one.ts'], ['/repo/b/one.ts']]);
  assert.deepEqual(plan(['/repo/a/one.ts', '/repo/a/two.ts', '/repo/b/one.ts'], 80, 79), [
    ['/repo/a/one.ts', '/repo/a/two.ts'],
    ['/repo/b/one.ts'],
  ]);
});

test('batched configs include project-wide fact files in every batch as non-reporting roots and warn on oversized retained roots', (context) => {
  const root = tempDirectory(context, 'loadwise-batch-facts-');
  fs.mkdirSync(path.join(root, 'alpha'), { recursive: true });
  fs.mkdirSync(path.join(root, 'beta'), { recursive: true });
  fs.writeFileSync(path.join(root, 'alpha', 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'beta', 'package.json'), '{}');
  fs.writeFileSync(
    path.join(root, 'alpha', 'security.ts'),
    "import helmet from 'helmet';\nexport function setup(app: any) { app.use(helmet()); }\n",
  );
  fs.writeFileSync(
    path.join(root, 'beta', 'server.ts'),
    "import express from 'express';\nexport const app = express();\napp.listen(3000);\n",
  );
  fs.writeFileSync(path.join(root, 'types.d.ts'), 'declare module "helmet";\ndeclare module "express";\n');
  fs.writeFileSync(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', skipLibCheck: true, types: [] } }),
  );

  const seenProgramFiles: string[][] = [];
  const inspectBatches: SourceAnalyzer = {
    pillar: 'security',
    analyzeFile: (program, source) => {
      seenProgramFiles.push(
        (program.getSourceFiles?.() ?? [])
          .filter((file) => !file.isDeclarationFile)
          .map((file) => path.basename(file.fileName))
          .sort(),
      );
      return [{ file: source.fileName, line: 1, column: 1, ruleId: 'seen', message: path.basename(source.fileName) }];
    },
  };

  const notes: string[] = [];
  const error = console.error;
  console.error = (message?: unknown) => void notes.push(String(message));
  context.after(() => (console.error = error));
  const result = withBatchLimit('50', () =>
    analyzeSources({ project: path.join(root, 'tsconfig.json'), files: [], analyzers: [inspectBatches] }),
  );
  console.error = error;

  assert.equal(result.batchedConfigs?.[0].batches, 2);
  assert.equal(result.findings.length, 2);
  assert.ok(seenProgramFiles.every((files) => files.includes('security.ts')));
  assert.ok(
    notes.some((line) => /retained declarations and project-wide roots .* exceed the .* batch budget/.test(line)),
  );
});
