// The scan cache keys a report by the Git repository's files, but TypeScript follows imports wherever they lead.
// A checker child whose report may be stored loads this module with --import; it watches file reads, and the
// first source file read from outside the repository tells the parent not to store the report.
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { packageRoot } from '../package-root.js';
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
// Program sources, the JSON modules they import (manifests and configs too) and Prisma schemas can change findings.
// A read outside the repository counts unless the parent keyed that exact file.
const sourceExtension = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|json|prisma)$/i;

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

type Roots = { topLevel: string; loadwiseRoot: string; keyedFiles: ReadonlySet<string> };
type Resolver = { roots(): Roots; realFolder(folder: string): string };

function realRoots(topLevel: string): Roots {
  // The parent names keyed files as Git and TypeScript spell them, which can differ from the child's spelling.
  const keyedFiles = new Set<string>();
  for (const file of keyedFilesFromEnvironment()) {
    try {
      keyedFiles.add(fs.realpathSync.native(file));
    } catch {
      // A missing file is keyed by its absence, and a lookup for it resolves through its folder.
      try {
        keyedFiles.add(path.join(fs.realpathSync.native(path.dirname(file)), path.basename(file)));
      } catch {
        // Nothing can be read in a folder that does not exist.
      }
    }
  }
  return { topLevel: fs.realpathSync.native(topLevel), loadwiseRoot: fs.realpathSync.native(packageRoot), keyedFiles };
}

function isOutsideSource(file: unknown, resolver: Resolver): boolean {
  if (typeof file !== 'string' || !sourceExtension.test(file)) return false;
  const absolute = path.resolve(file);
  let resolved: string;
  try {
    // A link anywhere above the read counts, also inside ignored folders and under node_modules.
    resolved = path.join(resolver.realFolder(path.dirname(absolute)), path.basename(absolute));
  } catch {
    // A file in a folder that cannot be resolved cannot be read either.
    return false;
  }
  const { topLevel, loadwiseRoot, keyedFiles } = resolver.roots();
  if (isPathInsideOrEqual(topLevel, resolved) || isPathInsideOrEqual(loadwiseRoot, resolved)) return false;
  // Installed packages are keyed by the install markers, so only a link out of node_modules counts.
  if (resolved.split(/[\\/]/).includes('node_modules')) return false;
  return !keyedFiles.has(resolved);
}

function reportOutsideSource(): void {
  if (!process.send || !process.connected || !process.env[topLevelVariable]) return;
  process.send(outsideSourceSignal, undefined, undefined, () => undefined);
}

function watchSourceReads(topLevel: string): void {
  let reported = false;
  let roots: Roots | undefined;
  // Each folder is resolved once, since a scan reads many files from few folders.
  const realFolders = new Map<string, string>();
  const resolver: Resolver = {
    roots: () => (roots ??= realRoots(topLevel)),
    realFolder(folder) {
      let real = realFolders.get(folder);
      if (real === undefined) {
        real = fs.realpathSync.native(folder);
        realFolders.set(folder, real);
      }
      return real;
    },
  };
  // Each wrapper forwards every overload unchanged, which its own signature cannot spell out.
  const watched = (read: (...call: never[]) => unknown) =>
    function watchedRead(this: unknown, ...call: unknown[]): unknown {
      if (!reported && isOutsideSource(call[0], resolver)) {
        reported = true;
        reportOutsideSource();
      }
      return Reflect.apply(read, this, call);
    };
  // Checkers read sources synchronously (TypeScript) and asynchronously (maintainability) alike.
  Object.assign(fs, { readFileSync: watched(fs.readFileSync), readFile: watched(fs.readFile) });
  Object.assign(fs.promises, { readFile: watched(fs.promises.readFile) });
  // Modules that imported these by name see the wrappers too.
  syncBuiltinESMExports();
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

export { inheritedSourceWatch, isOutsideSourceSignal, reportOutsideSource, sourceWatchSpawn };
