// The scan cache keys a report by the Git repository's files, but TypeScript follows imports wherever they lead.
// A checker child whose report may be stored loads this module with --import; it watches file reads, and the
// first source file read from outside the repository tells the parent not to store the report.
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { packageRoot } from '../package-root.js';
import { realExistingPrefix } from '../project-root.js';
import { loadwisePackages } from './scan-cache-loadwise-packages.js';
import { isPathInsideOrEqual } from '../system/path-inside.js';

/** What a cached run hands its child so the child can report sources read from outside the repository. */
export interface SourceWatch {
  topLevel: string;
  /** Files outside the repository whose contents the cache key already holds, such as tsconfig bases. */
  keyedFiles: readonly string[];
  onOutsideSource(): void;
}

const topLevelVariable = 'LOADWISE_INTERNAL_SCAN_CACHE_TOP_LEVEL';
const keyedFilesVariable = 'LOADWISE_INTERNAL_SCAN_CACHE_KEYED_FILES';
const outsideSourceSignal = 'loadwise:outside-repository-source';
// Program sources, the JSON modules they import (manifests and configs too), templates, Prisma schemas and Protobuf
// imports can change findings. A read outside the repository counts unless the parent keyed that exact file.
const sourceExtension = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|jsonc?|prisma|proto)$/i;

function keyedFilesFromEnvironment(): string[] {
  let listed: unknown;
  try {
    listed = JSON.parse(process.env[keyedFilesVariable] || '[]');
  } catch {
    // Keying nothing only means more reads count as outside, which is the safe direction.
    return [];
  }
  return Array.isArray(listed) ? listed.filter((file) => typeof file === 'string') : [];
}

type Roots = {
  topLevel: string;
  loadwiseRoot: string;
  loadwisePackages: readonly string[];
  keyedFiles: ReadonlySet<string>;
};

function realRoots(topLevel: string): Roots {
  // The parent names keyed files as Git and TypeScript spell them, which can differ from the child's spelling.
  const keyedFiles = new Set<string>();
  // A missing file is keyed by its absence, and a lookup for it resolves through its nearest existing folder.
  for (const file of keyedFilesFromEnvironment()) keyedFiles.add(realExistingPrefix(file));
  const loadwiseRoot = fs.realpathSync.native(packageRoot);
  return {
    topLevel: fs.realpathSync.native(topLevel),
    loadwiseRoot,
    loadwisePackages: loadwisePackages(loadwiseRoot),
    keyedFiles,
  };
}

// The install markers key node_modules in the repository and in every folder above it. Any other node_modules tree is
// not keyed, apart from Loadwise's own packages, whose versions the key holds.
function keyedInstall(resolved: string, { topLevel }: Roots): boolean {
  const segments = resolved.split(/[\\/]/);
  const index = segments.indexOf('node_modules');
  if (index < 1) return false;
  const owner = segments.slice(0, index).join(path.sep) + path.sep;
  return isPathInsideOrEqual(owner, topLevel);
}

// Read APIs also take file URLs and Buffers; a descriptor was already checked when it was opened.
function pathText(file: unknown): string | undefined {
  if (typeof file === 'string') return file;
  if (file instanceof URL) return file.protocol === 'file:' ? fileURLToPath(file) : undefined;
  return Buffer.isBuffer(file) ? file.toString() : undefined;
}

// Captured before the wrappers replace it, so resolving a watched path does not watch itself.
const lstatUnwatched = fs.lstatSync;

// A link anywhere on the path counts, the file itself included, also inside ignored folders and under node_modules.
// A missing file resolves through its nearest existing folder, since a later read of it would land there, except
// under a dangling link, whose target can appear anywhere: that path has no known place.
function resolvedPath(absolute: string): string | undefined {
  const missing: string[] = [];
  for (let current = absolute; ; current = path.dirname(current)) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing.reverse());
    } catch {
      if (lstatUnwatched(current, { throwIfNoEntry: false })?.isSymbolicLink()) return undefined;
      if (current === path.dirname(current)) return absolute;
      missing.push(path.basename(current));
    }
  }
}

function isOutsideSource(argument: unknown, roots: () => Roots): boolean {
  const file = pathText(argument);
  if (file === undefined || !sourceExtension.test(file)) return false;
  const resolved = resolvedPath(path.resolve(file));
  if (resolved === undefined) return true;
  const watched = roots();
  if (isPathInsideOrEqual(watched.topLevel, resolved) || isLoadwiseInstall(resolved, watched)) return false;
  return !keyedInstall(resolved, watched) && !watched.keyedFiles.has(resolved);
}

// TypeScript probes its own path with the case swapped to learn whether the file system is case-sensitive, so
// Loadwise's install counts in any letter case.
function isLoadwiseInstall(resolved: string, { loadwiseRoot, loadwisePackages }: Roots): boolean {
  const folded = resolved.toLowerCase();
  return [loadwiseRoot, ...loadwisePackages].some((installed) => isPathInsideOrEqual(installed.toLowerCase(), folded));
}

function reportOutsideSource(): void {
  if (!process.send || !process.connected || !process.env[topLevelVariable]) return;
  process.send(outsideSourceSignal, undefined, undefined, () => undefined);
}

// `fs.open` takes its callback where the flags would be, and opens for reading when they are left out.
function opensForReading(flags: unknown): boolean {
  if (flags === undefined || typeof flags === 'function') return true;
  if (typeof flags === 'number')
    return (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== fs.constants.O_WRONLY;
  return typeof flags === 'string' && (flags.includes('r') || flags.includes('+'));
}

// Set once this process watches its reads.
let noteRead: ((file: unknown) => void) | undefined;

function watchSourceReads(topLevel: string): void {
  let reported = false;
  // Resolved once, on the first watched read.
  let roots: Roots | undefined;
  const watchedRoots = () => (roots ??= realRoots(topLevel));
  const outside = (file: unknown) => {
    try {
      return isOutsideSource(file, watchedRoots);
    } catch {
      // The repository or Loadwise's install vanished mid-scan, as a concurrent install can do: the read goes ahead,
      // and the report is not stored.
      return true;
    }
  };
  noteRead = (file) => {
    if (reported || !outside(file)) return;
    reported = true;
    reportOutsideSource();
  };
  const note = noteRead;
  // Each wrapper forwards every overload unchanged, which its own signature cannot spell out.
  const watched = (read: (...call: never[]) => unknown, reads: (flags: unknown) => boolean = () => true) =>
    function watchedRead(this: unknown, ...call: unknown[]): unknown {
      if (reads(call[1])) note(call[0]);
      return Reflect.apply(read, this, call);
    };
  // Checkers read sources synchronously (TypeScript) and asynchronously (maintainability) alike.
  Object.assign(fs, { readFileSync: watched(fs.readFileSync), readFile: watched(fs.readFile) });
  Object.assign(fs.promises, { readFile: watched(fs.promises.readFile) });
  // A descriptor or stream read starts with an open, so opening a source to read it counts as reading it.
  Object.assign(fs, {
    openSync: watched(fs.openSync, opensForReading),
    open: watched(fs.open, opensForReading),
    createReadStream: watched(fs.createReadStream),
  });
  Object.assign(fs.promises, { open: watched(fs.promises.open, opensForReading) });
  // Module resolution probes candidates before it reads one, so an outside import that is still missing, and would
  // resolve once created, shows up only as a probe.
  Object.assign(fs, {
    statSync: watched(fs.statSync),
    lstatSync: watched(fs.lstatSync),
    existsSync: watched(fs.existsSync),
    accessSync: watched(fs.accessSync),
    stat: watched(fs.stat),
    lstat: watched(fs.lstat),
    access: watched(fs.access),
    exists: watched(fs.exists),
  });
  Object.assign(fs.promises, {
    stat: watched(fs.promises.stat),
    lstat: watched(fs.promises.lstat),
    access: watched(fs.promises.access),
  });
  // Modules that imported these by name see the wrappers too.
  syncBuiltinESMExports();
}

/** Checks sources a reader outside this process loaded, such as the TypeScript 7 native compiler, as if read here. */
function noteSourcesRead(files: readonly string[]): void {
  if (noteRead) for (const file of files) noteRead(file);
}

function isOutsideSourceSignal(message: unknown): boolean {
  return message === outsideSourceSignal;
}

/** The node arguments and environment that make a checker child watch its reads for `watch`. */
function sourceWatchSpawn(watch: SourceWatch): { execArgv: string[]; env: Record<string, string> } {
  return {
    execArgv: ['--import', pathToFileURL(import.meta.filename).href],
    env: { [topLevelVariable]: watch.topLevel, [keyedFilesVariable]: JSON.stringify(watch.keyedFiles) },
  };
}

/** The watch an uncached nested run passes on, so a grandchild's outside read still reaches the caching parent. */
function inheritedSourceWatch(): SourceWatch | undefined {
  const topLevel = process.env[topLevelVariable];
  return topLevel
    ? { topLevel, keyedFiles: keyedFilesFromEnvironment(), onOutsideSource: reportOutsideSource }
    : undefined;
}

// Only a process with a parent channel installs the wrapper, for the rest of its life. Worker threads have no
// process.send and stay unwatched; maintainability's scan workers read only the project files listed for them.
const watchedTopLevel = process.env[topLevelVariable];
if (watchedTopLevel && process.send) watchSourceReads(watchedTopLevel);

export { inheritedSourceWatch, isOutsideSourceSignal, noteSourcesRead, reportOutsideSource, sourceWatchSpawn };
