import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import type { TestContext } from 'node:test';
import type { Finding } from '../../../lib/shared/types.js';
import { proveBarrelSubpaths } from '../../../lib/performance/frontend/barrel-subpaths.js';
import { tempProject } from '../../shared/temp-project.js';

const cli = path.resolve(import.meta.dirname, '../../../bin/loadwise.js');
const tsconfig = JSON.stringify({
  compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, experimentalDecorators: true },
  include: ['*.ts', '*.tsx'],
});
const packageJson = '{"type":"module"}';

function run(root: string, args: readonly string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, LOADWISE_AGENT: '0', LOADWISE_NO_CACHE: '1', ...env },
  });
}

function performanceFindings(root: string): Finding[] {
  const result = run(root, ['perf', '-p', 'tsconfig.json', '--json', '--include-contextual']);
  assert.equal(result.status, 1, result.stderr);
  const report: { findings: Finding[] } = JSON.parse(result.stdout);
  return report.findings;
}

function previewAndApply(root: string, findings: readonly Finding[], contextual = false) {
  const ids = findings
    .map((finding) => {
      assert.ok(finding.id);
      return finding.id;
    })
    .join(',');
  const originals = new Map(
    findings
      .flatMap(({ fix }) => fix?.changes ?? [])
      .map(({ file }) => [file, fs.readFileSync(path.resolve(root, file), 'utf8')]),
  );
  if (!contextual) {
    const preview = run(root, ['fix', '--dry-run', '--id', ids, '--only', 'perf', '--json']);
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    assert.ok(preview.stdout.includes(ids.split(',')[0]));
    const bulk = run(root, ['fix', '--apply', '--only', 'perf', '--json']);
    assert.equal(bulk.status, 0, bulk.stderr || bulk.stdout);
  }
  for (const [file, before] of originals) assert.equal(fs.readFileSync(path.resolve(root, file), 'utf8'), before);
  const result = run(root, [
    'perf',
    '-p',
    'tsconfig.json',
    '--fix',
    '--only',
    ids,
    '--json',
    '--include-contextual',
    '--no-format',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  for (const [file, before] of originals) assert.notEqual(fs.readFileSync(path.resolve(root, file), 'utf8'), before);
}

const barrel = 'frontend-barrel-heavy-import';

function barrelProject(
  context: TestContext,
  { sideEffects = false, initialization = false, exportThrottle = true, differentBarrelType = false } = {},
) {
  const source =
    'import { debounce as delay, /* keep this note */ throttle as limit, type Timing as Options, type "Other-Timing" as OtherOptions } from "lodash";\nexport { delay, limit };\nexport type { Options, OtherOptions };\n';
  const root = tempProject(context, {
    'package.json': packageJson,
    'tsconfig.json': tsconfig,
    'widget.tsx': source,
    'node_modules/lodash/package.json': JSON.stringify({
      name: 'lodash',
      version: '1.0.0',
      type: 'module',
      sideEffects,
      exports: {
        '.': './index.js',
        './debounce': './debounce.js',
        ...(exportThrottle && { './throttle': './throttle.js' }),
      },
    }),
    'node_modules/lodash/index.js':
      (initialization ? 'console.log("observable");\n' : '') +
      'export { default as debounce } from "./debounce.js";\nexport { default as throttle } from "./throttle.js";\n',
    'node_modules/lodash/index.d.ts':
      (differentBarrelType
        ? 'export declare function debounce(): 1;\n'
        : 'export { default as debounce } from "./debounce.js";\n') +
      'export { default as throttle } from "./throttle.js";\nexport interface Timing { target: number }\nexport { type Timing as "Other-Timing" };',
    'node_modules/lodash/debounce.js': 'export default function debounce() { return 1; }',
    'node_modules/lodash/debounce.d.ts': 'export default function debounce(): number;',
    'node_modules/lodash/throttle.js': 'export default function throttle() { return 2; }',
    'node_modules/lodash/throttle.d.ts': 'export default function throttle(): number;',
  });
  return { root, file: path.join(root, 'widget.tsx'), source };
}

test('barrel previews preserve aliases, type-only specifiers and comments on verified paths', (context) => {
  const { root, file, source } = barrelProject(context);
  const finding = performanceFindings(root).find(({ ruleId }) => ruleId === barrel);
  assert.ok(finding?.fix?.requiresReview);
  const after = finding.fix.changes.map((change) => change.after).join('\n');
  assert.match(after, /import delay from "lodash\/debounce";/);
  assert.match(after, /import limit from "lodash\/throttle";/);
  assert.match(after, /import type \{ Timing as Options \} from "lodash";/);
  assert.match(after, /import type \{ "Other-Timing" as OtherOptions \} from "lodash";/);
  assert.match(after, /\/\* keep this note \*\//);
  assert.equal(fs.readFileSync(file, 'utf8'), source);
  previewAndApply(root, [finding], true);
});

test('barrel previews defer if either subpath fails resolution or the barrel initializes state', (context) => {
  for (const options of [{ exportThrottle: false }, { sideEffects: true }, { initialization: true }]) {
    const { root } = barrelProject(context, options);
    const finding = performanceFindings(root).find(({ ruleId }) => ruleId === barrel);
    assert.ok(finding);
    assert.equal(finding.fix, undefined);
  }
});

test('barrel previews defer when identical runtime exports expose different declarations', (context) => {
  const { root } = barrelProject(context, { differentBarrelType: true });
  const finding = performanceFindings(root).find(({ ruleId }) => ruleId === barrel);
  assert.ok(finding);
  assert.equal(finding.fix, undefined);
});

test('barrel preview skips resolution for runtime re-exports of unrelated names', (context) => {
  const { root, file, source } = barrelProject(context);
  const barrelFile = path.join(root, 'node_modules', 'lodash', 'index.js');
  fs.writeFileSync(
    barrelFile,
    'export { default as otherName } from "./unrelated-runtime.js";\n' + fs.readFileSync(barrelFile, 'utf8'),
  );
  const runtimeProbe = context.mock.method(ts.sys, 'fileExists');
  const [declaration] = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true).statements;
  assert.ok(ts.isImportDeclaration(declaration));
  assert.deepEqual(proveBarrelSubpaths(declaration, { module: ts.ModuleKind.NodeNext }), {
    debounce: 'lodash/debounce',
    throttle: 'lodash/throttle',
  });
  assert.equal(
    runtimeProbe.mock.calls.some(({ arguments: args }) => path.basename(args[0]).startsWith('unrelated-runtime.')),
    false,
  );
});

test('barrel preview respects explicit runtime exports and defers ambiguous stars', (context) => {
  const source = 'import { format as formatDate, parse as parseDate } from "date-fns";\n';
  const root = tempProject(context, {
    'package.json': packageJson,
    'widget.tsx': source,
    'node_modules/date-fns/package.json': JSON.stringify({
      name: 'date-fns',
      version: '1.0.0',
      type: 'module',
      sideEffects: false,
      exports: { '.': './index.js', './format': './format.js', './parse': './parse.js' },
    }),
    'node_modules/date-fns/index.d.ts': 'export { format } from "./format.js";\nexport { parse } from "./parse.js";\n',
    'node_modules/date-fns/format.d.ts': 'export declare function format(): number;\n',
    'node_modules/date-fns/format.js': 'export function format() { return 1; }\n',
    'node_modules/date-fns/alternate.js': 'export function format() { return 2; }\n',
    'node_modules/date-fns/parse.d.ts': 'export declare function parse(): number;\n',
    'node_modules/date-fns/parse.js': 'export function parse() { return 3; }\n',
  });
  const [declaration] = ts.createSourceFile(
    path.join(root, 'widget.tsx'),
    source,
    ts.ScriptTarget.Latest,
    true,
  ).statements;
  assert.ok(ts.isImportDeclaration(declaration));
  const options = { module: ts.ModuleKind.NodeNext };
  const barrelFile = path.join(root, 'node_modules', 'date-fns', 'index.js');
  const expected = { format: 'date-fns/format', parse: 'date-fns/parse' };
  for (const [exports, destinations] of [
    ['export * from "./format.js";', expected],
    ['export * from "./alternate.js"; export { format } from "./format.js";', expected],
    ['export * from "./format.js"; export { format } from "./alternate.js";', undefined],
    ['export * from "./format.js"; export * from "./alternate.js";', undefined],
  ] as const) {
    fs.writeFileSync(barrelFile, exports + '\nexport { parse } from "./parse.js";\n');
    assert.deepEqual(proveBarrelSubpaths(declaration, options), destinations, exports);
  }
});

test('barrel preview checks the emitted import condition under Preserve and Bundler', (context) => {
  const source = 'import { format as formatDate } from "date-fns";\n';
  const packageFolder = 'node_modules/date-fns';
  const root = tempProject(context, {
    'package.json': packageJson,
    'widget.tsx': source,
    [`${packageFolder}/index.js`]: 'export { format } from "date-fns/internal-format";\n',
    [`${packageFolder}/index.d.ts`]: 'export { format } from "./format.js";\n',
    [`${packageFolder}/format.js`]: 'export function format() { return 1; }\n',
    [`${packageFolder}/format.d.ts`]: 'export declare function format(): number;\n',
    [`${packageFolder}/alternate.js`]: 'export function format() { return 2; }\n',
  });
  const file = path.join(root, 'widget.tsx');
  const [declaration] = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true).statements;
  assert.ok(ts.isImportDeclaration(declaration));
  const options = { module: ts.ModuleKind.Preserve, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const manifest = path.join(root, packageFolder, 'package.json');
  const useImportTarget = (target: string) =>
    fs.writeFileSync(
      manifest,
      JSON.stringify({
        name: 'date-fns',
        sideEffects: false,
        exports: {
          '.': './index.js',
          './format': './format.js',
          './internal-format': { import: target, require: './format.js' },
        },
      }),
    );
  useImportTarget('./alternate.js');
  assert.equal(proveBarrelSubpaths(declaration, options), undefined);
  useImportTarget('./format.js');
  assert.deepEqual(proveBarrelSubpaths(declaration, options), { format: 'date-fns/format' });
});
