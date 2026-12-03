import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { packagePath } from '../shared/package-root.js';
import { writeResolvedFileAtomic } from '../shared/system/atomic-write.js';
import { absoluteSetting, editorDataDirectory, ensureEditorServer, type EditorServerCommand } from './setup-server.js';

function copyTemplate(relative: string, destination: string): void {
  const content = fs.readFileSync(packagePath('integrations', relative), 'utf8');
  writeResolvedFileAtomic(destination, content);
}

function prepareZed(directory: string, server: EditorServerCommand): string {
  fs.mkdirSync(path.join(directory, 'src'), { recursive: true });
  for (const file of ['extension.toml', 'Cargo.toml', 'Cargo.lock', 'src/lib.rs']) {
    copyTemplate('zed/' + file, path.join(directory, file));
  }
  writeResolvedFileAtomic(path.join(directory, 'server.json'), JSON.stringify([server.command, server.args[0]]));
  return [
    'In Zed run “zed: install dev extension” and select:',
    directory,
    'Zed compiles the extension using Rust installed via rustup. Open a supported file in a project folder.',
  ].join('\n');
}

function sublimePackages(): string {
  const home = os.homedir();
  if (process.platform === 'win32')
    return path.join(
      absoluteSetting(process.env.APPDATA) || path.join(home, 'AppData', 'Roaming'),
      'Sublime Text',
      'Packages',
    );
  if (process.platform === 'darwin')
    return path.join(home, 'Library', 'Application Support', 'Sublime Text', 'Packages');
  return path.join(
    absoluteSetting(process.env.XDG_CONFIG_HOME) || path.join(home, '.config'),
    'sublime-text',
    'Packages',
  );
}

const sublimePackage = 'LSP-loadwise';

function prepareSublime(directory: string, server: EditorServerCommand, packages: string): string {
  fs.mkdirSync(directory, { recursive: true });
  const settings = {
    command: ['${loadwise_node}', '${loadwise_cli}', 'lsp', '--stdio'],
    selector:
      'source.js, source.jsx, source.ts, source.tsx, text.html, source.vue, source.svelte, source.python, source.go, source.java, source.cs, source.rust, source.ruby, embedding.php, source.kotlin, source.Kotlin, source.c, source.c++',
    schemes: ['file'],
  };
  writeResolvedFileAtomic(
    path.join(directory, sublimePackage + '.sublime-settings'),
    JSON.stringify(settings, null, 2),
  );
  writeResolvedFileAtomic(
    path.join(directory, 'runtime.json'),
    JSON.stringify({ loadwise_node: server.command, loadwise_cli: server.args[0] }),
  );
  // Sublime isolates Python hosts. LSP and its helper must load in the same host.
  writeResolvedFileAtomic(path.join(directory, '.python-version'), '3.8\n');
  copyTemplate('sublime/plugin.py', path.join(directory, 'plugin.py'));

  const prerequisite = 'Install LSP with Package Control, then open a project folder and a supported source file.';
  if (!fs.statSync(packages, { throwIfNoEntry: false })?.isDirectory())
    return `In Sublime Text open Preferences > Browse Packages and copy this folder there:\n${directory}\n${prerequisite}`;
  const target = path.join(packages, sublimePackage);
  const existing = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!existing) fs.symlinkSync(directory, target, process.platform === 'win32' ? 'junction' : 'dir');
  else if (existing.isSymbolicLink() && !fs.statSync(target, { throwIfNoEntry: false }))
    throw new Error(
      `The Sublime package link at ${target} has a missing target. Remove the stale link and rerun setup. The generated Loadwise package is at ${directory}.`,
    );
  else if (!existing.isSymbolicLink() || fs.realpathSync(target) !== fs.realpathSync(directory))
    throw new Error(
      `Another Sublime package already exists at ${target}. The generated Loadwise package is at ${directory}.`,
    );
  return `Registered ${sublimePackage} in ${packages}.\n${prerequisite}`;
}

export async function setupConfiguredEditor(editor: 'zed' | 'sublime'): Promise<string> {
  const server = await ensureEditorServer();
  const root = editorDataDirectory();
  return editor === 'zed'
    ? prepareZed(path.join(root, 'zed'), server)
    : prepareSublime(path.join(root, 'sublime', sublimePackage), server, sublimePackages());
}
