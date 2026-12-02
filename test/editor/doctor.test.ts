import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const cli = path.resolve(import.meta.dirname, '../../bin/loadwise.js');

test('editor doctor diagnoses a selected workspace without printing machine paths', (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-editor-doctor-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const workspace = path.join(directory, 'packages', 'application');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(directory, 'package.json'), '{"workspaces":["packages/*"]}');
  fs.writeFileSync(path.join(directory, 'loadwise.config.json'), '{"checkers":["perf","rel"]}');
  fs.writeFileSync(path.join(workspace, 'package.json'), '{"name":"application"}');
  fs.writeFileSync(path.join(workspace, 'tsconfig.json'), '{}');

  const run = spawnSync(
    process.execPath,
    [cli, 'editor', 'doctor', directory, '--workspace', 'application', '--json'],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /loadwise-editor-doctor-/);
  const report = JSON.parse(run.stdout);
  assert.equal(report.node, process.versions.node);
  assert.match(report.loadwise, /^\d+\.\d+\.\d+/);
  assert.equal(report.config.file, 'loadwise.config.json');
  assert.deepEqual(report.config.checkers, ['perf', 'rel']);
  assert.deepEqual(report.workspaces, [
    {
      name: 'application',
      location: 'packages/application',
      project: 'packages/application/tsconfig.json',
    },
  ]);
  assert.match(report.native.status, /^(available|unavailable)$/);
  assert.equal(report.editor.status, 'not-requested');
  assert.equal(fs.readdirSync(directory).length, 3);

  for (const [args, reason] of [
    [['--editor', 'nvim'], /Choose one of the VSIX editors/],
    [['--workspace', path.join(directory, 'missing')], /Invalid --workspace selector/],
  ] as const) {
    const rejected = spawnSync(process.execPath, [cli, 'editor', 'doctor', directory, ...args], {
      encoding: 'utf8',
      env: { ...process.env, LOADWISE_CRASH_REPORTS: '0' },
    });
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, reason);
    assert.doesNotMatch(rejected.stderr, /loadwise-editor-doctor-|Unexpected Loadwise error|--report-crashes/);
    assert.equal(rejected.stdout, '');
  }
});

test('editor doctor reports missing native binaries and stale extension versions without exposing paths', async () => {
  const { extensionStatus, nativeStatus } = await import('../../lib/editor/doctor.js');
  const missing = nativeStatus(() => {
    throw new Error('private/path/to/native/binary');
  });
  assert.equal(missing.status, 'unavailable');
  assert.match(missing.reason ?? '', /npm install --include=optional/);
  assert.doesNotMatch(JSON.stringify(missing), /private\/path/);
  assert.equal(nativeStatus(() => process.execPath).status, 'available');
  assert.equal(extensionStatus('other.editor@1.2.3\r\nIbrahimHafez1.loadwise@0.6.2', '0.7.0').status, 'mismatch');
  assert.equal(extensionStatus('IbrahimHafez1.loadwise@0.7.0', '0.7.0').status, 'matching');
  assert.equal(extensionStatus('other.editor@1.2.3', '0.7.0').status, 'missing');
});
