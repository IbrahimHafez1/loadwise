import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { writeVimPlugin } from '../../lib/editor/setup-vim.js';
import type { EditorServerCommand } from '../../lib/editor/setup-server.js';
import { tempDirectory } from '../shared/temp-project.js';

test('Vim registers the durable server as literal arguments alongside other vim-lsp clients', (context) => {
  const directory = tempDirectory(context, 'loadwise-vim-');
  const server: EditorServerCommand = {
    command: path.join(directory, "user's | node"),
    args: [path.join(directory, 'language server.js'), 'lsp', '--stdio'],
  };
  const filename = writeVimPlugin(directory, server);
  assert.equal(filename, path.join(directory, 'plugin', 'loadwise.vim'));
  const original = fs.readFileSync(filename, 'utf8');
  const serialized = /json_decode\('(.*)'\)/.exec(original)?.[1];
  assert.ok(serialized);
  assert.deepEqual(JSON.parse(serialized.replaceAll("''", "'")), [server.command, ...server.args]);
  assert.match(original, /autocmd User lsp_setup/);
  assert.match(original, /lsp#get_server_names\(\)/);
  assert.equal(writeVimPlugin(directory, server), filename);
  assert.equal(fs.readFileSync(filename, 'utf8'), original);
  server.command = path.join(directory, 'new node');
  writeVimPlugin(directory, server);
  assert.ok(fs.readFileSync(filename, 'utf8').includes('new node'));
});

test('Vim setup preserves a user-owned plugin and the vimrc', (context) => {
  const directory = tempDirectory(context, 'loadwise-vim-owned-');
  const existing = 'let g:my_settings = 1\n';
  const filename = path.join(directory, 'plugin', 'loadwise.vim');
  const vimrc = path.join(directory, 'vimrc');
  fs.mkdirSync(path.dirname(filename));
  fs.writeFileSync(filename, existing);
  fs.writeFileSync(vimrc, existing);
  assert.throws(
    () => writeVimPlugin(directory, { command: process.execPath, args: ['server.js', 'lsp', '--stdio'] }),
    /user-managed/,
  );
  assert.equal(fs.readFileSync(filename, 'utf8'), existing);
  assert.equal(fs.readFileSync(vimrc, 'utf8'), existing);
});
