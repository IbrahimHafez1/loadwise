import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startLspClient } from '../../dist/test/editor/lsp-client.js';

const extension = path.join(process.env.RUNNER_TEMP, 'loadwise-vsix', 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(extension, 'package.json'), 'utf8'));
const expectedVersion = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
assert.equal(manifest.version, expectedVersion);
assert.ok(fs.statSync(path.join(extension, manifest.main)).isFile());
const clientRequire = createRequire(path.join(extension, 'package.json'));
for (const dependency of ['vscode-languageclient/node', 'semver']) {
  const packagedPath = path.relative(extension, clientRequire.resolve(dependency));
  assert.ok(packagedPath.startsWith('node_modules' + path.sep), dependency + ' is missing from the packaged client');
}

const cli = path.join(extension, 'server', 'dist', 'bin', 'loadwise.js');
const project = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'loadwise-vsix-smoke-'));
const { projectCli } = await import(pathToFileURL(path.join(extension, 'project-cli.js')));
const workspace = path.join(project, 'workspace');
const member = path.join(workspace, 'packages', 'app');
const independent = path.join(workspace, 'independent');
const localPackage = path.join(workspace, 'node_modules', 'loadwise');
const localCli = path.join(localPackage, 'checker.js');
for (const directory of [member, independent, localPackage]) fs.mkdirSync(directory, { recursive: true });
fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }));
fs.writeFileSync(path.join(member, 'package.json'), JSON.stringify({ name: 'workspace-app' }));
fs.writeFileSync(
  path.join(localPackage, 'package.json'),
  JSON.stringify({ name: 'loadwise', version: expectedVersion.split('-', 1)[0], bin: { loadwise: 'checker.js' } }),
);
fs.writeFileSync(localCli, '');
assert.equal(await projectCli(member), fs.realpathSync(localCli));
assert.equal(await projectCli(independent), undefined);

const python = path.join(project, 'scan.py');
fs.writeFileSync(python, 'import re\nfor item in items:\n    re.compile("ab")\n');
const scan = spawnSync(process.execPath, [cli, 'perf', 'polyglot', python, '--json'], {
  cwd: project,
  encoding: 'utf8',
  timeout: 30_000,
});
assert.equal(scan.status, 1, scan.stderr || scan.error?.message);
assert.ok(JSON.parse(scan.stdout).findings.some((finding) => finding.ruleId === 'python-fixed-regex-in-loop'));

const client = startLspClient(project, cli);
const timeout = setTimeout(() => client.child.kill(), 30_000);
try {
  const initialized = await Promise.race([
    client.request('initialize', { processId: process.pid, rootUri: null, capabilities: {} }),
    client.exited.then((code) => {
      throw new Error(`Packaged language server exited before initialization (${code}): ${client.stderr()}`);
    }),
  ]);
  assert.deepEqual(initialized.serverInfo, { name: 'loadwise', version: expectedVersion });
  assert.ok(initialized.capabilities.codeActionProvider);
  client.notify('initialized', {});
  await Promise.race([
    client.request('shutdown'),
    client.exited.then(() => {
      throw new Error('Packaged language server exited before shutdown.');
    }),
  ]);
  client.notify('exit');
  assert.equal(await client.exited, 0, client.stderr());
} finally {
  clearTimeout(timeout);
  if (client.child.exitCode === null) client.child.kill();
}
