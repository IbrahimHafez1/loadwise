import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tempProject } from '../shared/temp-project.js';

const setupModule = new URL('../../lib/editor/native-setup.js', import.meta.url).href;
const configure = `import {setupNativeEditor} from ${JSON.stringify(setupModule)};
const [editor, cli] = process.argv.slice(1);
console.log(setupNativeEditor(editor, {command: process.execPath, args: [cli, 'lsp', '--stdio']}));`;

test('native editor setup creates, repeats and upgrades generated files while preserving custom configurations', (context) => {
  const directory = tempProject(context, {}, { prefix: 'loadwise-native-setup-' });
  const config = path.join(directory, 'config');
  const env = { ...process.env, XDG_CONFIG_HOME: config, APPDATA: config, NVIM_APPNAME: 'nvim-test' };
  function setup(editor: string, cli: string) {
    return execFileSync(process.execPath, ['--input-type=module', '-e', configure, editor, cli], {
      cwd: directory,
      env,
      encoding: 'utf8',
      windowsHide: true,
    });
  }
  const servers = ['server v1', 'server v2'].map((name) => path.join(directory, name, 'loadwise.js'));
  const editors = [
    { name: 'nvim', config: 'nvim-test/plugin/loadwise.lua', expected: "vim.lsp.enable('loadwise')" },
    {
      name: 'helix',
      config: 'helix/languages.toml',
      expected: 'language-servers = ["typescript-language-server", "loadwise"]',
    },
    { name: 'emacs', config: 'loadwise/loadwise-eglot.el', expected: '(defun loadwise-eglot ()' },
  ];
  for (const editor of editors) {
    const file = path.join(config, editor.config);
    assert.match(setup(editor.name, servers[0]), /Configured/);
    const before = fs.readFileSync(file, 'utf8');
    assert.ok(before.includes(editor.expected), before);
    assert.match(setup(editor.name, servers[0]), /Already configured/);
    assert.match(setup(editor.name, servers[1]), /Updated/);
    const updated = fs.readFileSync(file, 'utf8');
    assert.ok(updated.includes('server v2'));
    const custom = updated + '\nuser changes\n';
    fs.writeFileSync(file, custom);
    const instructions = setup(editor.name, servers[0]);
    assert.match(instructions, /manual merge/);
    assert.ok(instructions.includes('server v1'));
    assert.equal(fs.readFileSync(file, 'utf8'), custom);
  }
  const lisp = fs.readFileSync(path.join(config, 'loadwise/loadwise-eglot.el'), 'utf8');
  assert.match(lisp, /eglot-current-server/);
  assert.match(lisp, /let \(\(eglot-server-programs/);
});
