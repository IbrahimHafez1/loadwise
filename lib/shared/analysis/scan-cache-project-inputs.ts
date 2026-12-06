import crypto, { type Hash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nextConfigNames } from './next-env-config.js';
import { isPathInsideOrEqual } from '../system/path-inside.js';
import { parseMaintainabilityArguments } from '../../maintainability/cli/scan-arguments.js';
import { lockfileNames } from '../../security/deps/lockfiles.js';

type FileHash = (filename: string, stat: fs.Stats) => string | undefined;

// Checkers read these from disk to select sources, so their contents count even when Git ignores them.
// The dependency checks read a lockfile and its registry settings even when Git ignores them.
const registryConfigNames = ['.npmrc', 'bunfig.toml'];
const projectConfigNames = [
  'tsconfig.json',
  'jsconfig.json',
  'pnpm-workspace.yaml',
  'lerna.json',
  ...lockfileNames,
  ...registryConfigNames,
];
const projectInputs = /(?:^|\/)(?:package|[jt]sconfig)\.json$|\.[cm]?[jt]sx?$/i;

export function addAncestorDirectories(directories: Set<string>, directory: string): void {
  for (let folder = directory; !directories.has(folder); folder = path.posix.dirname(folder)) {
    directories.add(folder);
  }
}

function projectConfigHash(absolute: string, fileHash: FileHash): string | undefined {
  try {
    const stat = fs.statSync(absolute, { throwIfNoEntry: false });
    if (stat?.isFile()) return fileHash(absolute, stat);
  } catch {
    // An indexed path can have a missing or replaced parent in the working tree.
  }
}

function hashIgnoredPackageInputs(
  hash: Hash,
  root: string,
  directory: string,
  names: ReadonlySet<string>,
  fileHash: FileHash,
): void {
  const manifestName = path.posix.join(directory, 'package.json');
  const filename = path.join(root, manifestName);
  const manifest = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!manifest) return;
  if (!names.has(manifestName)) {
    // Other checkers read a linked manifest's contents, but only a regular file can own a Next config.
    const target = manifest.isSymbolicLink() ? fs.statSync(filename, { throwIfNoEntry: false }) : manifest;
    hash.update(`\0manifest\0${manifestName}\0${manifest.mode}\0${target?.isFile() ? fileHash(filename, target) : ''}`);
  }
  if (!manifest.isFile()) return;
  // Only package directories can own Next configs. A second path of any type makes publication ambiguous.
  for (const config of nextConfigNames) {
    const name = path.posix.join(directory, config);
    if (names.has(name)) continue;
    const candidate = path.join(root, name);
    const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
    if (stat) hash.update(`\0next-config\0${name}\0${stat.isFile() ? fileHash(candidate, stat) : stat.mode}`);
  }
}

// Configless and workspace discovery check source ancestors on disk, including markers Git ignores.
export function hashIgnoredProjectConfigs(
  hash: Hash,
  topLevel: string,
  relativeCwd: string,
  names: ReadonlySet<string>,
  fileHash: FileHash,
): void {
  const directories = new Set(['.']);
  addAncestorDirectories(directories, relativeCwd || '.');
  for (const name of names) {
    if (projectInputs.test(name)) addAncestorDirectories(directories, path.posix.dirname(name));
  }
  for (const directory of directories) {
    hashIgnoredPackageInputs(hash, topLevel, directory, names, fileHash);
    for (const configName of projectConfigNames) {
      const name = path.posix.join(directory, configName);
      if (names.has(name)) continue;
      const configHash = projectConfigHash(path.join(topLevel, name), fileHash);
      if (configHash !== undefined) hash.update(`\0project-config\0${name}\0${configHash}`);
    }
  }
}

// Git lists a linked folder as one entry, so the files it holds outside the repository are missing from the
// fingerprint while checkers still read them.
export function linksOutside(absolute: string, realTopLevel: () => string): boolean {
  try {
    if (!fs.statSync(absolute, { throwIfNoEntry: false })?.isDirectory()) return false;
    return !isPathInsideOrEqual(realTopLevel(), fs.realpathSync.native(absolute));
  } catch {
    return true;
  }
}

// The dependency checks also read the user's npm and Bun registry settings, from the environment and the home folder.
const registryVariables = ['BUN_CONFIG_REGISTRY', 'NPM_CONFIG_REGISTRY', 'NPM_CONFIG_USERCONFIG', 'XDG_CONFIG_HOME'];

export function registryConfigFingerprint(cwd: string): string {
  const home = os.homedir();
  const { NPM_CONFIG_USERCONFIG, XDG_CONFIG_HOME } = process.env;
  const configHome = XDG_CONFIG_HOME && path.isAbsolute(XDG_CONFIG_HOME) ? XDG_CONFIG_HOME : home;
  const files = [path.join(home, '.npmrc'), path.join(configHome, '.npmrc'), path.join(configHome, '.bunfig.toml')];
  if (NPM_CONFIG_USERCONFIG) files.push(path.resolve(cwd, NPM_CONFIG_USERCONFIG));
  const hash = crypto.createHash('sha1');
  for (const name of registryVariables) hash.update(`${name}=${process.env[name] ?? ''}\0`);
  for (const file of files) {
    let contents = '\0absent';
    try {
      contents = fs.readFileSync(file, 'utf8');
    } catch {
      // A missing or unreadable file leaves the registry unchanged, as the checks read it.
    }
    hash.update(`${file}\0${contents}\0`);
  }
  return hash.digest('hex');
}

// Only a link whose target leaves the repository makes a checker read outside it. A dangling link resolves to itself.
export function targetsOutside(absolute: string, realTopLevel: () => string): boolean {
  try {
    return !isPathInsideOrEqual(realTopLevel(), fs.realpathSync.native(absolute));
  } catch {
    return false;
  }
}

// The keyed files travel to the checker in one environment variable, which Windows limits to 32,767 characters.
const keyedFilesLimit = 30_000;

export function fitsKeyedFiles(keyedFiles: readonly string[]): boolean {
  return JSON.stringify(keyedFiles).length <= keyedFilesLimit;
}

export function isLink(file: string): boolean {
  try {
    return fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  } catch {
    // An unreadable entry is not followed by the checkers either.
    return false;
  }
}

export function insideGitRepository(directory: string): boolean {
  if (process.env.GIT_DIR) return true;
  for (let ancestor = directory; ; ancestor = path.dirname(ancestor)) {
    try {
      if (fs.lstatSync(path.join(ancestor, '.git'), { throwIfNoEntry: false })) return true;
    } catch {
      // Membership cannot be ruled out, so the scan is not keyed from another folder; the caller bypasses the cache.
      return true;
    }
    if (path.dirname(ancestor) === ancestor) return false;
  }
}

// The folder a checker child scans: its `-p`/`--project` value, or maintainability's positional folder. `check` runs
// each pillar as such a child with `-p <path>`, so a `check path/to/app` from outside a repository is cached there.
export function scannedProject(args: readonly string[], cwd: string): string | undefined {
  const flagIndex = args.findIndex((arg) => arg === '-p' || arg === '--project');
  let named =
    flagIndex >= 0 ? args[flagIndex + 1] : args.find((arg) => arg.startsWith('--project='))?.slice('--project='.length);
  if (named === undefined && args[0] === 'maint') {
    try {
      named = parseMaintainabilityArguments(args.slice(1)).positionals[0];
    } catch {
      return undefined;
    }
  }
  if (!named) return undefined;
  const absolute = path.resolve(cwd, named);
  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(absolute, { throwIfNoEntry: false });
  } catch {
    // A looping or unreadable path is the checker's to report; the scan runs uncached.
    return undefined;
  }
  if (stat?.isDirectory()) return absolute;
  return stat?.isFile() ? path.dirname(absolute) : undefined;
}
