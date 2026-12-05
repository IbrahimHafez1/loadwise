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
  onOutsideSource(): void;
}

const topLevelVariable = 'LOADWISE_INTERNAL_SCAN_CACHE_TOP_LEVEL';
const outsideSourceSignal = 'loadwise:outside-repository-source';
// Configs and manifests outside the repository are read routinely (package.json type lookups) and are keyed
// separately; only program sources can change findings unseen.
const sourceExtension = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i;

function outsideRepository(absolute: string, topLevel: string, loadwiseRoot: string): boolean {
  return (
    !absolute.split(/[\\/]/).includes('node_modules') &&
    !isPathInsideOrEqual(loadwiseRoot, absolute) &&
    !isPathInsideOrEqual(topLevel, absolute)
  );
}

type Roots = { topLevel: string; loadwiseRoot: string };

function realRoots(topLevel: string): Roots {
  return { topLevel: fs.realpathSync.native(topLevel), loadwiseRoot: fs.realpathSync.native(packageRoot) };
}

function isOutsideSource(file: unknown, topLevel: string, real: () => Roots): boolean {
  if (typeof file !== 'string' || !sourceExtension.test(file)) return false;
  const absolute = path.resolve(file);
  if (!outsideRepository(absolute, topLevel, packageRoot)) return false;
  // A read, the repository or Loadwise may go through a link, a junction or a Windows short name.
  try {
    const roots = real();
    return outsideRepository(fs.realpathSync.native(absolute), roots.topLevel, roots.loadwiseRoot);
  } catch {
    // A file that cannot be resolved cannot be read either.
    return false;
  }
}

function reportOutsideSource(): void {
  if (!process.send || !process.connected || !process.env[topLevelVariable]) return;
  process.send(outsideSourceSignal, undefined, undefined, () => undefined);
}

function watchSourceReads(topLevel: string): void {
  const readFileSync = fs.readFileSync;
  let reported = false;
  // Resolved once, on the first read that looks outside, since most scans never make one.
  let roots: Roots | undefined;
  const real = () => (roots ??= realRoots(topLevel));
  function watchedReadFileSync(this: unknown, ...call: Parameters<typeof readFileSync>): unknown {
    if (!reported && isOutsideSource(call[0], topLevel, real)) {
      reported = true;
      reportOutsideSource();
    }
    return Reflect.apply(readFileSync, this, call);
  }
  // The wrapper forwards every overload unchanged, which its own signature cannot spell out.
  Object.assign(fs, { readFileSync: watchedReadFileSync });
  // Modules that imported readFileSync by name see the wrapper too.
  syncBuiltinESMExports();
}

function isOutsideSourceSignal(message: unknown): boolean {
  return message === outsideSourceSignal;
}

/** The node arguments and environment that make a checker child watch its reads for `watch`. */
function sourceWatchSpawn(watch: SourceWatch): { execArgv: string[]; env: Record<string, string> } {
  return {
    execArgv: ['--import', pathToFileURL(import.meta.filename).href],
    env: { [topLevelVariable]: watch.topLevel },
  };
}

/** The watch an uncached nested run passes on, so a grandchild's outside read still reaches the caching parent. */
function inheritedSourceWatch(): SourceWatch | undefined {
  const topLevel = process.env[topLevelVariable];
  return topLevel ? { topLevel, onOutsideSource: reportOutsideSource } : undefined;
}

// Only a process with a parent channel installs the wrapper, for the rest of its life. Worker threads have no
// process.send and stay unwatched; maintainability's scan workers read only the project files listed for them.
const watchedTopLevel = process.env[topLevelVariable];
if (watchedTopLevel && process.send) watchSourceReads(watchedTopLevel);

export { inheritedSourceWatch, isOutsideSourceSignal, reportOutsideSource, sourceWatchSpawn };
