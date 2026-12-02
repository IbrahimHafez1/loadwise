import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { listFiles } from '../../lib/maintainability/cli/inputs.js';
import { listProjectFiles, searchTrackedText } from '../../lib/security/files/project-files.js';
import { loadSettings } from '../../lib/shared/config.js';
import { createIgnoreMatcher } from '../../lib/shared/system/glob.js';
import { tempDirectory } from './temp-project.js';

test('a leading exclamation mark in a string ignore remains literal', (context) => {
  const directory = tempDirectory(context, 'loadwise-literal-ignore-');
  fs.writeFileSync(path.join(directory, 'loadwise.config.json'), JSON.stringify({ ignore: ['!generated'] }));
  const { isIgnored } = loadSettings({ directory });
  assert.ok(isIgnored);
  assert.equal(isIgnored(directory, '!generated/file.ts'), true);
  assert.equal(isIgnored(directory, 'generated/file.ts'), false);
});

test('an ignored subtree only needs traversal where a later exception can reach it', (context) => {
  const directory = tempDirectory(context, 'loadwise-ignore-exceptions-');
  const ignore = [
    'generated',
    { include: 'generated/reviewed' },
    'generated/reviewed/private',
    'snapshots',
    { include: 'snapshots/{stable,release}/keep.ts' },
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
    JSON.stringify({ ignore: [{ include: 'generated/reviewed' }, 'generated'] }),
  );
  assert.equal(loadSettings({ directory }).isIgnored?.(directory, 'generated', true), true);
});

test('anchored wildcards and brace alternatives prune unreachable subtrees', () => {
  const match = createIgnoreMatcher(['generated', { include: '*/reviewed/**' }]);
  assert.equal(match('generated', true), false);
  assert.equal(match('generated/other', true), true);
  assert.equal(match('generated/reviewed/file.ts'), false);

  const alternative = createIgnoreMatcher(['archive', { include: '{snapshots,review}/kept/*.ts' }]);
  assert.equal(alternative('archive', true), true);
  const spanning = createIgnoreMatcher(['archive', { include: '{archive/review,src}/keep.ts' }]);
  assert.equal(spanning('archive', true), false);
  assert.equal(spanning('archive/review/keep.ts'), false);
});

test('include entries validate exactly one non-empty glob', (context) => {
  const directory = tempDirectory(context, 'loadwise-include-policy-');
  const filename = path.join(directory, 'loadwise.config.json');
  for (const entry of [{ include: '' }, { include: 'kept', extra: true }, { excludes: 'kept' }, null]) {
    fs.writeFileSync(filename, JSON.stringify({ ignore: [entry] }));
    assert.throws(() => loadSettings({ directory }), /ignore must be an array/);
  }
});

test('a narrow exception reaches the same files in directory walks and Git inventories', (context) => {
  const directory = tempDirectory(context, 'loadwise-ignore-inventory-');
  fs.writeFileSync(
    path.join(directory, 'loadwise.config.json'),
    JSON.stringify({ ignore: ['generated', { include: '*/reviewed' }, 'generated/reviewed/hidden.ts'] }),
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
  assert.ok(tracked.exclusions?.has(':(exclude,literal)generated/other'));
  assert.deepEqual(generated(listFiles(directory, [], ignore)), [kept]);
  const found = searchTrackedText(directory, 'display', tracked.exclusions);
  assert.deepEqual([...(found ?? [])].map(relative), [kept]);
});

test('tracked prefilter pathspecs stay bounded for an ambiguous glob without including ignored results', (context) => {
  const directory = tempDirectory(context, 'loadwise-ignore-budget-');
  const generated = path.join(directory, 'generated');
  fs.mkdirSync(generated);
  const ignoredCount = 180;
  for (let index = 0; index < ignoredCount; index++) {
    fs.writeFileSync(path.join(generated, `file-${index}-${'x'.repeat(100)}.ts`), 'export const sample = 1;');
  }
  const kept = path.join(directory, 'kept.ts');
  fs.writeFileSync(kept, 'export const sample = 1;');
  for (const args of [
    ['init', '-q'],
    ['add', '.'],
  ]) {
    const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
  }
  const match = createIgnoreMatcher(['generated', { include: '**/reviewed.ts' }]);
  const inventory = listProjectFiles(directory, (file, subtree) =>
    match(path.relative(directory, file).split(path.sep).join('/'), subtree),
  );
  assert.deepEqual(inventory.files, [kept]);
  assert.ok(inventory.exclusions && inventory.exclusions.size < ignoredCount);
  const hits = searchTrackedText(directory, 'sample', inventory.exclusions);
  assert.ok(hits?.has(kept));
  assert.deepEqual(
    inventory.files.filter((file) => hits.has(file)),
    [kept],
  );
});
