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
