import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import type { TestContext } from 'node:test';
import { standaloneFindings, sweptFolders } from '../../lib/reliability/standalone-sources.js';
import { tempProject } from '../shared/temp-project.js';
import { executable } from '../../lib/performance/engine/native-runtime.js';

const emptyCatch = 'function run() {\n  try {\n    work();\n  } catch {}\n}\n';
const cli = path.resolve(import.meta.dirname, '../../bin/loadwise.js');
const engines = ['js'];
try {
  executable();
  engines.push('native');
} catch {
  // The native compiler is an optional dependency.
}

function repository(context: TestContext, files: Record<string, string>): string {
  const directory = tempProject(context, files, { prefix: 'loadwise-swept-' });
  fs.mkdirSync(path.join(directory, '.git'));
  return directory;
}

// The files a sweep reports, given the files the programs analyzed.
function reported(directory: string, folders: string[], scanned: string[]): string[] {
  const analyzed = new Set(scanned.map((file) => path.join(directory, file)));
  return standaloneFindings(folders, (file) => analyzed.has(file))
    .map((finding) => path.relative(directory, finding.file ?? '').replaceAll('\\', '/'))
    .sort();
}

test('a config named on the command line sweeps only the folders holding its sources', (context) => {
  const directory = repository(context, {
    'tsconfig.server.json': '{"include":["src/server"]}',
    'src/server/main.ts': 'export {};\n',
    'src/server/helper.js': emptyCatch,
    'src/build/index.js': emptyCatch,
    'src/compiled/x.js': emptyCatch,
  });
  const folders = sweptFolders({
    config: path.join(directory, 'tsconfig.server.json'),
    scope: directory,
    explicit: true,
    fileNames: [path.join(directory, 'src/server/main.ts')],
  });
  assert.deepEqual(folders, [path.join(directory, 'src', 'server')]);
  assert.deepEqual(reported(directory, folders, ['src/server/main.ts']), ['src/server/helper.js']);
  for (const engine of engines) {
    assert.deepEqual(scan(directory, engine, '-p', 'tsconfig.server.json'), ['src/server/helper.js']);
  }
});

function scan(directory: string, engine: string, ...args: string[]): string[] {
  const run = spawnSync(process.execPath, [cli, 'rel', '--engine', engine, '--json', ...args], {
    cwd: directory,
    encoding: 'utf8',
  });
  assert.equal(run.status, 1, run.stderr);
  const { findings }: { findings: { file: string; ruleId: string }[] } = JSON.parse(run.stdout);
  return findings
    .filter(({ ruleId }) => ruleId === 'swallowed-error')
    .map(({ file }) => file)
    .sort();
}

test('a folder input and the packages of a whole monorepo keep their sweep', (context) => {
  const directory = repository(context, {
    'package.json': '{"private":true,"workspaces":["packages/*"]}',
    'packages/a/package.json': '{"name":"a"}',
    'packages/a/tsconfig.json': '{}',
    'packages/b/package.json': '{"name":"b"}',
    'packages/b/tsconfig.json': '{}',
  });
  const configA = path.join(directory, 'packages/a/tsconfig.json');
  const folderInput = { config: configA, scope: path.join(directory, 'packages/a'), fileNames: [] };
  assert.deepEqual(sweptFolders(folderInput), [path.join(directory, 'packages/a')]);
  assert.deepEqual(sweptFolders({ config: configA, fileNames: [] }), [directory]);
});

test('packages picked with --workspace sweep only their own folders', (context) => {
  const directory = repository(context, {
    'package.json': '{"private":true,"workspaces":["packages/*"]}',
    'packages/a/package.json': '{"name":"a"}',
    'packages/a/tsconfig.json': '{"include":["src"]}',
    'packages/a/src/index.ts': 'export {};\n',
    'packages/a/tools/script.js': emptyCatch,
    'packages/b/package.json': '{"name":"b"}',
    'packages/b/index.js': emptyCatch,
    'tools/root-script.js': emptyCatch,
  });
  for (const engine of engines) {
    assert.deepEqual(scan(directory, engine, '--workspace', 'a'), ['packages/a/tools/script.js']);
  }
});

test('compiled folders and files with a bundle banner are not swept', (context) => {
  const directory = repository(context, {
    'src/compiled/react-dom/index.js': emptyCatch,
    'src/copied/dompurify.js': '/*! @license DOMPurify 3.0.0 | Apache-2.0 */\n' + emptyCatch,
    'src/vendored/runtime.js': '/**\n * @license MIT\n */\n' + emptyCatch,
    'src/own/licensed.js': '/** @license MIT */\n' + emptyCatch,
    'src/own/spdx.js': '/*! @license Apache-2.0 */\n' + emptyCatch,
    'src/own/license-header.ts': '/**\n * @license MIT\n */\n' + emptyCatch,
    'src/own/script.js': '// Builds the site.\n' + emptyCatch,
  });
  assert.deepEqual(reported(directory, [directory], []), [
    'src/own/license-header.ts',
    'src/own/licensed.js',
    'src/own/script.js',
    'src/own/spdx.js',
  ]);
});
