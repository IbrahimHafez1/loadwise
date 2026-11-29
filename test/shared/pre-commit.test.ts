import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { packagePath } from '../../lib/shared/package-root.js';
import { tempProject } from './temp-project.js';

const hookDirectory = 'hooks';
const configuration = [
  '.editorconfig',
  '.gitattributes',
  '.gitignore',
  '.oxlintrc.json',
  '.prettierignore',
  '.prettierrc.json',
];

function git(root: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
}

function repository(context: TestContext, files: Record<string, string>): string {
  const root = tempProject(context, files, { prefix: 'loadwise-format-hook-' });
  for (const file of configuration) fs.copyFileSync(packagePath(file), path.join(root, file));
  fs.symlinkSync(packagePath('node_modules'), path.join(root, 'node_modules'), 'junction');
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.name', 'Format fixture');
  git(root, 'config', 'user.email', 'format@example.test');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.hooksPath', hookDirectory);
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', 'Initialize fixture');
  fs.cpSync(packagePath(hookDirectory), path.join(root, hookDirectory), { recursive: true });
  return root;
}

test('the pre-commit hook formats a fully staged source file with a space in its name', (context) => {
  const file = 'package info.ts';
  const root = repository(context, { [file]: 'export const first = 1;\n' });
  fs.writeFileSync(path.join(root, file), 'export const first={name:"entry"}\n');
  git(root, 'add', '--', file);
  git(root, 'commit', '--quiet', '-m', 'Format fully staged source');
  const expected = "export const first = { name: 'entry' };\n";
  assert.equal(git(root, 'show', `HEAD:${file}`), expected);
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), expected);
});

test('the pre-commit hook formats staged source with a large unrelated working diff', (context) => {
  const file = 'entry [draft].ts';
  const root = repository(context, { [file]: 'export const first = 1;\n' });
  const blob = git(root, 'rev-parse', `HEAD:${file}`).trim();
  // Track missing paths directly so Git reports over 1 MiB of unrelated working deletions.
  const longName = 'x'.repeat(180);
  const missingFiles = Array.from(
    { length: 6_000 },
    (_, index) => `100644 ${blob}\tunrelated/${longName}-${index}.txt\n`,
  ).join('');
  const result = spawnSync('git', ['update-index', '--index-info'], {
    cwd: root,
    encoding: 'utf8',
    input: missingFiles,
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  const tree = git(root, 'write-tree').trim();
  const baseline = git(root, 'commit-tree', tree, '-p', 'HEAD', '-m', 'Track unrelated paths').trim();
  git(root, 'update-ref', 'HEAD', baseline);

  fs.writeFileSync(path.join(root, file), 'export const first={name:"entry"}\n');
  git(root, 'add', '--', file);
  git(root, 'commit', '--quiet', '-m', 'Format staged source in a large worktree');

  const expected = "export const first = { name: 'entry' };\n";
  assert.equal(git(root, 'show', `HEAD:${file}`), expected);
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), expected);
});

test('the pre-commit hook formats the staged snapshot without staging or editing working changes', (context) => {
  const file = 'entry.ts';
  const root = repository(context, { [file]: 'export const first = 1;\nexport const second = 2;\n' });
  fs.writeFileSync(path.join(root, file), 'export const first={name:"entry"}\nexport const second = 2;\n');
  git(root, 'add', '--', file);
  // The unstaged lint error must not block the staged snapshot from being committed.
  const working = 'export const first={name:"entry"}\nvar second = 3;\n';
  fs.writeFileSync(path.join(root, file), working);
  git(root, 'commit', '--quiet', '-m', 'Format staged source only');
  assert.equal(
    git(root, 'show', `HEAD:${file}`),
    "export const first = { name: 'entry' };\nexport const second = 2;\n",
  );
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), working);
});

for (const { name, trackFileMode } of [
  { name: 'formats only the index when the working copy has an unstaged executable bit', trackFileMode: true },
  { name: 'keeps an ignored executable bit when syncing formatted content', trackFileMode: false },
]) {
  test(`the pre-commit hook ${name}`, { skip: process.platform === 'win32' }, (context) => {
    const file = 'entry.ts';
    const root = repository(context, { [file]: 'export const first = 1;\n' });
    const target = path.join(root, file);
    const staged = 'export const first={name:"entry"}\n';
    const formatted = "export const first = { name: 'entry' };\n";
    git(root, 'config', 'core.filemode', String(trackFileMode));
    fs.writeFileSync(target, staged);
    git(root, 'add', '--', file);
    fs.chmodSync(target, 0o755);

    git(root, 'commit', '--quiet', '-m', 'Format source with a working mode change');

    assert.match(git(root, 'ls-tree', 'HEAD', '--', file), /^100644 blob /);
    assert.equal(git(root, 'show', `HEAD:${file}`), formatted);
    assert.equal(fs.statSync(target).mode & 0o777, 0o755);
    assert.equal(fs.readFileSync(target, 'utf8'), trackFileMode ? staged : formatted);
  });
}

test('a lint error in the staged snapshot leaves both copies untouched', (context) => {
  const file = 'entry.ts';
  const working = 'export const first = 1;\n';
  const root = repository(context, { [file]: working });
  const staged = 'export const first={name:"entry"}\nvar unused = 3;\n';
  fs.writeFileSync(path.join(root, file), staged);
  git(root, 'add', '--', file);
  fs.writeFileSync(path.join(root, file), working);
  const commit = spawnSync('git', ['commit', '--quiet', '-m', 'Reject staged lint error'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(commit.status, 1);
  assert.match(commit.stderr + commit.stdout, /eslint\(no-unused-vars\)/);
  assert.equal(git(root, 'show', `:${file}`), staged);
  assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), working);
});
