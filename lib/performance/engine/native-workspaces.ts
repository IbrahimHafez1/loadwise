import fs from 'node:fs';
import type { CompilerOptions } from 'typescript';
import path from 'node:path';
import { workspacePackagesAround, workspaceSourceEntry } from '../../shared/workspaces.js';
import { normalizeSlashes } from '../../shared/system/posix-path.js';

interface WorkspaceLookups {
  packagesByRoot: Map<string, Map<string, string>>;
  sourceEntries: Map<string, string | undefined>;
  installedPaths: Map<string, boolean>;
}

let taskLookups: WorkspaceLookups | undefined;

// A scan visits all its configs in one synchronous task, so the monorepo's packages, their source
// entries and installed links are looked up once per scan. The memo ends with the task, so the next
// scan in watch mode or the language server sees the workspace as it is then.
function currentLookups(): WorkspaceLookups {
  if (!taskLookups) {
    taskLookups = { packagesByRoot: new Map(), sourceEntries: new Map(), installedPaths: new Map() };
    queueMicrotask(() => {
      taskLookups = undefined;
    });
  }
  return taskLookups;
}

function isInstalled(name: string, fromDirectory: string, installedPaths: Map<string, boolean>): boolean {
  for (let current = path.resolve(fromDirectory); ; current = path.dirname(current)) {
    const link = path.join(current, 'node_modules', name);
    let exists = installedPaths.get(link);
    if (exists === undefined) {
      exists = fs.existsSync(link);
      installedPaths.set(link, exists);
    }
    if (exists) return true;
    if (path.dirname(current) === current) return false;
  }
}

function sourceEntry(directory: string, sourceEntries: Map<string, string | undefined>): string | undefined {
  if (!sourceEntries.has(directory)) sourceEntries.set(directory, workspaceSourceEntry(directory, ''));
  return sourceEntries.get(directory);
}

// Imports of a sibling workspace package that is not installed resolve to its source through
// `paths`, so rules see the types it exports, as in the TypeScript engine. Patterns the project
// declares keep their meaning.
function withWorkspaceSources(options: CompilerOptions, configDirectory: string): CompilerOptions {
  const lookups = currentLookups();
  const packages = workspacePackagesAround(configDirectory, lookups.packagesByRoot);
  const paths: Record<string, string[]> = { ...options.paths };
  for (const [name, directory] of packages) {
    if (isInstalled(name, configDirectory, lookups.installedPaths)) continue;
    const entry = sourceEntry(directory, lookups.sourceEntries);
    if (entry && !(name in paths)) paths[name] = [normalizeSlashes(entry)];
    const subpaths = `${name}/*`;
    if (!(subpaths in paths))
      paths[subpaths] = [
        normalizeSlashes(path.join(directory, 'src', '*')),
        normalizeSlashes(path.join(directory, '*')),
      ];
  }
  return Object.keys(paths).length ? { ...options, paths } : options;
}

export { withWorkspaceSources };
