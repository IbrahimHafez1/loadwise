import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setupZed } from '../../lib/editor/zed-setup.js';
import type { EditorServerCommand } from '../../lib/editor/setup-server.js';
import { tempDirectory } from '../shared/temp-project.js';

function fixture(context: { after(cleanup: () => void): void }, withModule: boolean) {
  const root = tempDirectory(context, 'loadwise-zed-setup-');
  const packaged = path.join(root, 'package with space', 'integrations', 'zed');
  fs.mkdirSync(path.join(packaged, 'src'), { recursive: true });
  for (const file of ['extension.toml', 'Cargo.toml', 'Cargo.lock', 'LICENSE', 'src/lib.rs'])
    fs.writeFileSync(path.join(packaged, file), `packaged ${file}`);
  if (withModule) fs.writeFileSync(path.join(packaged, 'extension.wasm'), Buffer.from([0, 97, 115, 109]));
  const paths = {
    zed: path.join(root, 'Zed data'),
    packaged,
    development: path.join(root, 'development'),
    settings: path.join(root, 'Zed config', 'settings.json'),
  };
  const server = (version: string): EditorServerCommand => ({
    command: path.join(root, 'node dir', 'node'),
    args: [path.join(root, `servers ${version}`, 'loadwise.js'), 'lsp', '--stdio'],
  });
  const registered = () =>
    JSON.parse(fs.readFileSync(path.join(paths.zed, 'extensions', 'work', 'loadwise', 'server.json'), 'utf8'));
  return { root, paths, server, registered, installed: path.join(paths.zed, 'extensions', 'installed', 'loadwise') };
}

test('Zed setup installs the prebuilt extension and records the server for runtime resolution', (context) => {
  const { paths, server, registered, installed } = fixture(context, true);
  const output = setupZed(paths, server('1'));
  assert.ok(output.includes(installed));
  assert.deepEqual(fs.readdirSync(installed).sort(), ['LICENSE', 'extension.toml', 'extension.wasm']);
  assert.deepEqual([...fs.readFileSync(path.join(installed, 'extension.wasm'))], [0, 97, 115, 109]);
  assert.deepEqual(registered(), server('1'));
  assert.equal(fs.existsSync(paths.development), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(paths.settings, 'utf8')), {
    auto_update_extensions: { loadwise: false },
  });

  // An upgrade only rewrites the recorded server; the installed extension stays as it was.
  setupZed(paths, server('2'));
  assert.deepEqual(registered(), server('2'));
  assert.deepEqual(fs.readdirSync(installed).sort(), ['LICENSE', 'extension.toml', 'extension.wasm']);
});

test('Zed setup replaces a development install link without touching its source folder', (context) => {
  const { root, paths, server, installed } = fixture(context, true);
  const source = path.join(root, 'dev source');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'extension.toml'), 'dev manifest');
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  fs.symlinkSync(source, installed, process.platform === 'win32' ? 'junction' : 'dir');
  setupZed(paths, server('1'));
  assert.equal(fs.lstatSync(installed).isSymbolicLink(), false);
  assert.equal(fs.readFileSync(path.join(installed, 'extension.toml'), 'utf8'), 'packaged extension.toml');
  assert.deepEqual(fs.readdirSync(source), ['extension.toml']);
  assert.equal(fs.readFileSync(path.join(source, 'extension.toml'), 'utf8'), 'dev manifest');
});

test('Zed setup prepares a development extension when the package has no prebuilt module', (context) => {
  const { paths, server, registered, installed } = fixture(context, false);
  const output = setupZed(paths, server('1'));
  assert.match(output, /zed: install dev extension/);
  assert.ok(output.includes(paths.development));
  assert.equal(fs.readFileSync(path.join(paths.development, 'src', 'lib.rs'), 'utf8'), 'packaged src/lib.rs');
  assert.equal(fs.existsSync(installed), false);
  assert.equal(fs.existsSync(paths.settings), false);
  assert.deepEqual(registered(), server('1'));
});
