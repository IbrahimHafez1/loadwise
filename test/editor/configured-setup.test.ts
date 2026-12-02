import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { packageManifest } from '../../lib/shared/package-root.js';
import { tempDirectory } from '../shared/temp-project.js';

const cli = path.resolve(import.meta.dirname, '../../bin/loadwise.js');

function setupFixture(context: { after(cleanup: () => void): void }) {
  const root = tempDirectory(context, 'loadwise-configured-editor-');
  const home = path.join(root, 'editor $home');
  const local = path.join(home, 'local');
  const roaming = path.join(home, 'roaming');
  const data = path.join(
    process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : local,
    'loadwise',
    'editor',
  );
  const packages =
    process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'Sublime Text', 'Packages')
      : path.join(roaming, process.platform === 'win32' ? 'Sublime Text' : 'sublime-text', 'Packages');
  const binary = path.join(
    data,
    'servers',
    [packageManifest.version, process.platform, process.arch].join('-'),
    'node_modules',
    'loadwise',
    'dist',
    'bin',
    'loadwise.js',
  );
  fs.mkdirSync(path.dirname(binary), { recursive: true });
  fs.writeFileSync(binary, '');
  function run(editor: string) {
    return spawnSync(process.execPath, [cli, 'editor', 'setup', '--editor', editor], {
      cwd: root,
      env: {
        ...process.env,
        USERPROFILE: home,
        HOME: home,
        XDG_CONFIG_HOME: roaming,
        XDG_DATA_HOME: local,
        LOCALAPPDATA: local,
        APPDATA: roaming,
      },
      encoding: 'utf8',
    });
  }
  return { binary, data, packages, run };
}

test('Zed setup provides a development extension with absolute runtime paths', (context) => {
  const { run, binary, data } = setupFixture(context);
  const result = run('zed');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /zed: install dev extension/);
  const directory = path.join(data, 'zed');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'server.json'), 'utf8')), [
    process.execPath,
    binary,
  ]);
  assert.ok(result.stdout.includes(directory));
  const manifest = fs.readFileSync(path.join(directory, 'extension.toml'), 'utf8');
  assert.match(manifest, /\[language_servers\.loadwise\]/);
  const languages = JSON.parse(/^languages = (\[.*\])$/m.exec(manifest)?.[1] ?? '[]');
  for (const language of ['TypeScript', 'Ruby', 'PHP', 'Kotlin', 'C', 'C++']) assert.ok(languages.includes(language));
  assert.equal(run('zed').status, 0);
});

test('Sublime setup links a separate package and preserves existing registrations', (context) => {
  const { run, binary, data, packages } = setupFixture(context);
  assert.match(run('sublime').stdout, /Preferences > Browse Packages/);
  fs.mkdirSync(packages, { recursive: true });
  const result = run('sublime');
  assert.equal(result.status, 0, result.stderr);
  const installed = path.join(packages, 'LSP-loadwise');
  assert.equal(fs.realpathSync(installed), fs.realpathSync(path.join(data, 'sublime', 'LSP-loadwise')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(installed, 'runtime.json'), 'utf8')), {
    loadwise_node: process.execPath,
    loadwise_cli: binary,
  });
  assert.equal(fs.readFileSync(path.join(installed, '.python-version'), 'utf8').trim(), '3.8');
  const settings = JSON.parse(fs.readFileSync(path.join(installed, 'LSP-loadwise.sublime-settings'), 'utf8'));
  assert.deepEqual(settings.command, ['${loadwise_node}', '${loadwise_cli}', 'lsp', '--stdio']);
  const selectors = settings.selector.split(', ');
  for (const selector of [
    'source.ts',
    'source.ruby',
    'embedding.php',
    'source.kotlin',
    'source.Kotlin',
    'source.c',
    'source.c++',
  ])
    assert.ok(selectors.includes(selector));
  assert.equal(run('sublime').status, 0);
  fs.unlinkSync(installed);
  fs.symlinkSync(path.join(data, 'missing-package'), installed, process.platform === 'win32' ? 'junction' : 'dir');
  const dangling = run('sublime');
  assert.equal(dangling.status, 2);
  assert.ok(dangling.stderr.includes(installed));
  assert.match(dangling.stderr, /missing target.*Remove the stale link and rerun setup/);
  assert.ok(dangling.stderr.includes(path.join(data, 'sublime', 'LSP-loadwise')));
  assert.equal(fs.lstatSync(installed).isSymbolicLink(), true);
  fs.unlinkSync(installed);
  fs.mkdirSync(installed);
  fs.writeFileSync(path.join(installed, 'plugin.py'), '# user package');
  assert.equal(run('sublime').status, 2);
  assert.equal(fs.readFileSync(path.join(installed, 'plugin.py'), 'utf8'), '# user package');
});
