import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renameWithRetry, writeResolvedFileAtomic } from '../shared/system/atomic-write.js';
import { absoluteSetting, type EditorServerCommand } from './setup-server.js';
import { autoUpdateSettingLine, disableZedAutoUpdate } from './zed-settings.js';

export const zedExtensionId = 'loadwise';
// The manifest goes last so Zed never indexes a manifest without its module.
const packagedFiles = ['LICENSE', 'extension.wasm', 'extension.toml'];
const developmentFiles = ['extension.toml', 'Cargo.toml', 'Cargo.lock', 'LICENSE', 'src/lib.rs'];

/** Zed's data directory, matching `paths::data_dir` in the Zed source. */
export function zedDataDirectory(): string {
  const home = os.homedir();
  if (process.platform === 'win32')
    return path.join(absoluteSetting(process.env.LOCALAPPDATA) ?? path.join(home, 'AppData', 'Local'), 'Zed');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Zed');
  const data =
    absoluteSetting(process.env.FLATPAK_XDG_DATA_HOME) ??
    absoluteSetting(process.env.XDG_DATA_HOME) ??
    path.join(home, '.local', 'share');
  return path.join(data, 'zed');
}

function copyFileAtomic(source: string, target: string): void {
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
  try {
    fs.copyFileSync(source, temporary);
    renameWithRetry(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

/**
 * Records the user-level server in the extension's work directory. The extension reads it at launch,
 * so a Loadwise upgrade only rewrites this file and never rebuilds the extension.
 */
function registerServer(zedDirectory: string, server: EditorServerCommand): void {
  const workDirectory = path.join(zedDirectory, 'extensions', 'work', zedExtensionId);
  fs.mkdirSync(workDirectory, { recursive: true });
  writeResolvedFileAtomic(
    path.join(workDirectory, 'server.json'),
    JSON.stringify({ command: server.command, args: server.args }, null, 2),
  );
}

/** Copies the prebuilt extension where Zed keeps extensions installed from its registry. */
function installPackagedExtension(zedDirectory: string, packagedDirectory: string): string {
  const installedRoot = path.join(zedDirectory, 'extensions', 'installed');
  const target = path.join(installedRoot, zedExtensionId);
  // A development install is a link to its source folder; replace the link, never the folder it points to.
  if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(target);
  fs.mkdirSync(target, { recursive: true });
  for (const file of packagedFiles) {
    copyFileAtomic(path.join(packagedDirectory, file), path.join(target, file));
  }
  // Zed rebuilds its extension index at startup when the installed folder is newer than the index.
  const now = new Date();
  fs.utimesSync(installedRoot, now, now);
  return target;
}

function prepareDevelopmentExtension(packagedDirectory: string, directory: string): void {
  fs.mkdirSync(path.join(directory, 'src'), { recursive: true });
  for (const file of developmentFiles) {
    writeResolvedFileAtomic(path.join(directory, file), fs.readFileSync(path.join(packagedDirectory, file), 'utf8'));
  }
}

export interface ZedSetupPaths {
  /** Zed's data directory. */
  zed: string;
  /** The `integrations/zed` folder shipped in the Loadwise package. */
  packaged: string;
  /** Where to write the development extension when the package has no prebuilt module. */
  development: string;
  /** Zed's user settings file. */
  settings: string;
}

export function setupZed(paths: ZedSetupPaths, server: EditorServerCommand): string {
  registerServer(paths.zed, server);
  const launch = `Loadwise server: ${[server.command, ...server.args].join(' ')}`;
  if (fs.statSync(path.join(paths.packaged, 'extension.wasm'), { throwIfNoEntry: false })?.isFile()) {
    // Opt out before installing: Zed would otherwise replace this copy with any registry extension using the same id.
    const autoUpdate = disableZedAutoUpdate(paths.settings, zedExtensionId);
    const installed = installPackagedExtension(paths.zed, paths.packaged);
    return [
      `Installed the Loadwise Zed extension in ${installed}.`,
      autoUpdate.status === 'manual'
        ? `Warning: ${paths.settings} was left unchanged because ${autoUpdate.reason}. Add this setting so Zed never replaces the extension from its registry:\n${autoUpdateSettingLine(zedExtensionId)}`
        : `Zed registry auto-updates are off for this extension in ${paths.settings}.`,
      launch,
      'Restart Zed, then open a supported file in a trusted project folder.',
    ].join('\n');
  }
  // Source checkouts have no prebuilt module until `npm run build:zed`; contributors build it in Zed instead.
  prepareDevelopmentExtension(paths.packaged, paths.development);
  return [
    'This Loadwise build has no prebuilt Zed extension. In Zed run “zed: install dev extension” and select:',
    paths.development,
    'Zed compiles the extension using Rust installed via rustup.',
    launch,
  ].join('\n');
}
