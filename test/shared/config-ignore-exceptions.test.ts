import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { listFiles } from '../../lib/maintainability/cli/inputs.js';
import { listProjectFiles, searchTrackedText } from '../../lib/security/files/project-files.js';
import { loadSettings } from '../../lib/shared/config.js';
import { tempDirectory } from './temp-project.js';

test('an ignored subtree only needs traversal where a later exception can reach it', (context) => {
  const directory = tempDirectory(context, 'loadwise-ignore-exceptions-');
  const ignore = [
    'generated',
    '!generated/reviewed',
    'generated/reviewed/private',
    'snapshots',
    '!snapshots/{stable,release}/keep.ts',
    './!literal',
  ];
  fs.writeFileSync(path.join(directory, 'loadwise.config.json'), JSON.stringify({ ignore }));
  const { isIgnored } = loadSettings({ directory });
  assert.ok(isIgnored);

  assert.equal(isIgnored(directory, 'generated'), true);
  assert.equal(isIgnored(directory, 'generated', true), false);
  assert.equal(isIgnored(directory, 'generated/other', true), true);
  assert.equal(isIgnored(directory, 'generated/reviewed/doc.ts'), false);
  assert.equal(isIgnored(directory, 'generated/reviewed/private', true), true);
  assert.equal(isIgnored(directory, 'snapshots', true), false);
  assert.equal(isIgnored(directory, 'snapshots/stable/keep.ts'), false);
  assert.equal(isIgnored(directory, 'snapshots/stable/other.ts'), true);
  assert.equal(isIgnored(directory, '!literal'), true);

  fs.writeFileSync(
    path.join(directory, 'loadwise.config.json'),
    JSON.stringify({ ignore: ['!generated/reviewed', 'generated'] }),
  );
  assert.equal(loadSettings({ directory }).isIgnored?.(directory, 'generated', true), true);
});

test('a narrow exception reaches the same files in directory walks and Git inventories', (context) => {
  const directory = tempDirectory(context, 'loadwise-ignore-inventory-');
  fs.writeFileSync(
    path.join(directory, 'loadwise.config.json'),
    JSON.stringify({ ignore: ['generated', '!generated/reviewed', 'generated/reviewed/hidden.ts'] }),
  );
  const kept = 'generated/reviewed/page.ts';
  for (const name of ['generated/other/file.ts', 'generated/reviewed/hidden.ts', kept]) {
    const filename = path.join(directory, name);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, 'export const display = "label";');
  }
  const { isIgnored } = loadSettings({ directory });
  assert.ok(isIgnored);
  const ignore = (file: string, subtree?: boolean) => isIgnored(directory, file, subtree);
  const generated = (files: string[]) => files.filter((file) => file.startsWith('generated/'));
  const relative = (file: string) => path.relative(directory, file).split(path.sep).join('/');

  const before = listProjectFiles(directory, ignore);
  assert.equal(before.tracked, false);
  assert.deepEqual(generated(before.files.map(relative)), [kept]);
  assert.deepEqual(generated(listFiles(directory, [], ignore)), [kept]);

  for (const args of [
    ['init', '-q'],
    ['add', '.'],
  ]) {
    const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
  }
  const tracked = listProjectFiles(directory, ignore);
  assert.equal(tracked.tracked, true);
  assert.deepEqual(generated(tracked.files.map(relative)), [kept]);
  assert.deepEqual(generated(listFiles(directory, [], ignore)), [kept]);
  const found = searchTrackedText(directory, 'display', tracked.exclusions);
  assert.deepEqual([...(found ?? [])].map(relative), [kept]);
});
