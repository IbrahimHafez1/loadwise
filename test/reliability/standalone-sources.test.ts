import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import type { TestContext } from 'node:test';
import { standaloneFindings, sweptFolders } from '../../lib/reliability/standalone-sources.js';
import { executable } from '../../lib/performance/engine/native-runtime.js';

const emptyCatch = 'function run() {\n  try {\n    work();\n  } catch {}\n}\n';
const cli = path.resolve(import.meta.dirname, '../../bin/loadwise.js');
const engines = ['js'];
const [major, minor] = process.versions.node.split('.').map(Number);
try {
  if (major > 22 || (major === 22 && minor >= 13)) {
    executable();
    engines.push('native');
  }
} catch {
  // The native compiler is an optional dependency.
}

function repository(context: TestContext, files: Record<string, string>): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-swept-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    const destination = path.join(directory, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, source);
  }
  fs.mkdirSync(path.join(directory, '.git'));
  return directory;
}

// The files a sweep reports, given the files the programs analyzed.
function reported(directory: string, folders: string[], scanned: string[]): string[] {
  const analyzed = new Set(scanned.map((file) => path.join(directory, file)));
  return standaloneFindings(folders, (file) => analyzed.has(file), [])
    .map((finding) => path.relative(directory, finding.file ?? '').replaceAll('\\', '/'))
    .sort();
}

test('a config named on the command line sweeps only the folders holding its sources', (context) => {
  const directory = repository(context, {
    'tsconfig.server.json': '{"include":["src/server"]}',
    'src/server/main.ts': 'export {};\n',
    'src/server/helper.js': emptyCatch,
    'src/build/index.js': emptyCatch,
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

test('an unfiltered workspace sweep is bounded by its requested root', (context) => {
  const directory = repository(context, {
    'monorepo/package.json': '{"private":true,"workspaces":["packages/*"]}',
    'monorepo/packages/a/package.json': '{"name":"a"}',
    'monorepo/packages/a/tsconfig.json': '{"include":["src"]}',
    'monorepo/packages/a/src/index.ts': 'export {};\n',
    'monorepo/tools/script.js': emptyCatch,
    'outside.js': emptyCatch,
  });
  for (const engine of engines) {
    assert.deepEqual(scan(directory, engine, '-p', 'monorepo'), ['monorepo/tools/script.js']);
  }
});

test('malformed standalone reliability files are reported as skipped', (context) => {
  const directory = repository(context, {
    'tsconfig.json': '{"compilerOptions":{"allowJs":true},"include":["src"]}',
    'src/index.ts': 'export {};\n',
    'tools/bad.ts': 'const = ;\n',
  });
  for (const engine of engines) {
    const run = spawnSync(process.execPath, [cli, 'rel', '--engine', engine, '--json'], {
      cwd: directory,
      encoding: 'utf8',
    });
    assert.equal(run.status, 2, run.stderr + run.stdout);
    assert.match(run.stderr, /tools[\\/]bad\.ts.*Skipped that file/);
    const { skippedFiles, findings } = JSON.parse(run.stdout);
    assert.deepEqual(
      skippedFiles.map(({ file }: { file: string }) => file),
      ['tools/bad.ts'],
    );
    assert.deepEqual(findings, []);
  }
});

test('standalone reliability ignores unparsable files outside rule applicability', (context) => {
  const directory = repository(context, {
    'tsconfig.json': '{"compilerOptions":{"allowJs":true},"include":["src"]}',
    'src/index.ts': 'export {};\n',
    'tests/parser-fixtures/bad.ts': 'const = ;\n',
    'assets/bad.ts': 'const = ;\n',
    'tools/generated.ts': '// @generated\nconst = ;\n',
  });
  for (const engine of engines) {
    const run = spawnSync(process.execPath, [cli, 'rel', '--engine', engine, '--json'], {
      cwd: directory,
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const { skippedFiles, findings } = JSON.parse(run.stdout);
    assert.equal(skippedFiles, undefined);
    assert.deepEqual(findings, []);
  }
});

test('a standalone check counts as coverage when no program analyzed a file', (context) => {
  const directory = repository(context, {
    // With `allowJs` on, no standalone-settings program takes the script, so only the sweep reads it.
    'tsconfig.json': '{"files":["missing.ts"],"compilerOptions":{"allowJs":true}}',
    'tools/run.js': emptyCatch,
  });
  for (const engine of engines) {
    assert.deepEqual(scan(directory, engine), ['tools/run.js']);
    fs.writeFileSync(path.join(directory, 'tools/run.js'), 'work();\n');
    const clean = spawnSync(process.execPath, [cli, 'rel', '--engine', engine, '--json'], {
      cwd: directory,
      encoding: 'utf8',
    });
    assert.equal(clean.status, 0, clean.stderr);
    fs.writeFileSync(path.join(directory, 'tools/run.js'), emptyCatch);
  }
});
