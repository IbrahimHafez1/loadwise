import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import type { GitEntrySource } from '../types/git-entry-source.js';

interface RepositoryInventory {
  entries: string[];
  directoryCases: ReadonlyMap<string, string | null>;
}

const gitLocationOverrides = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_CEILING_DIRECTORIES',
  'GIT_IMPLICIT_WORK_TREE',
];

function listWorkingTree(directory: string) {
  return spawnSync(
    'git',
    ['-C', directory, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'],
    {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 128 * 1024 * 1024,
    },
  );
}

function repositoryCandidate(directory: string): string | undefined {
  try {
    if (fs.realpathSync.native(directory) !== directory) return;
    const device = fs.statSync(directory).dev;
    for (let folder = directory; ; folder = path.dirname(folder)) {
      if (fs.statSync(folder).dev !== device) return;
      const marker = fs.lstatSync(path.join(folder, '.git'), { throwIfNoEntry: false });
      if (marker) return marker.isDirectory() || marker.isFile() ? folder : undefined;
      if (folder === path.dirname(folder)) return;
    }
  } catch {
    // The usual directory-scoped Git call should decide how to handle this path.
  }
}

// macOS filesystem names can be NFD where Git records NFC, so the key ignores both form and case.
function foldedPrefix(prefix: string): string {
  return prefix.normalize('NFC').toUpperCase();
}

function directoryCases(entries: readonly string[]): Map<string, string | null> {
  const cases = new Map<string, string | null>();
  let previous = '';
  for (const entry of entries) {
    for (let separator = entry.lastIndexOf('/'); separator >= 0; separator = entry.lastIndexOf('/', separator - 1)) {
      const prefix = entry.slice(0, separator + 1);
      // The sorted entries sharing a directory prefix are contiguous.
      if (previous.startsWith(prefix)) break;
      const folded = foldedPrefix(prefix);
      cases.set(folded, cases.has(folded) ? null : prefix);
    }
    previous = entry;
  }
  return cases;
}

function repositoryEntries(root: string, scope: string): RepositoryInventory | undefined {
  const top = spawnSync('git', ['-C', scope, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  if (top.status !== 0 || path.normalize(top.stdout.replace(/\r?\n$/, '')) !== root) return;
  const result = listWorkingTree(scope);
  // A warning can mean one directory was unreadable. Keep the original per-directory behavior.
  if (result.status === 0 && !result.stderr && (!result.stdout || result.stdout.endsWith('\0'))) {
    const entries = result.stdout.split('\0').filter(Boolean).sort();
    return { entries, directoryCases: directoryCases(entries) };
  }
}

function entriesUnder(entries: readonly string[], prefix: string): string[] {
  let first = 0;
  let end = entries.length;
  while (first < end) {
    const middle = first + Math.floor((end - first) / 2);
    if (entries[middle] < prefix) first = middle + 1;
    else end = middle;
  }
  const matches: string[] = [];
  while (entries[first]?.startsWith(prefix)) matches.push(entries[first++].slice(prefix.length));
  return matches;
}

// The raw Git listing is shared only during one discovery. Package-specific excludes, symlink
// checks and nested repository handling still happen after each package's entries are selected.
function workspaceGitEntries(workspace: string): GitEntrySource {
  const scope = path.resolve(workspace);
  const repositories = new Map<string, RepositoryInventory | undefined>();
  return (absolute) => {
    if (gitLocationOverrides.some((name) => process.env[name] !== undefined)) return;
    const directory = path.resolve(absolute);
    const root = repositoryCandidate(directory);
    if (!root) return;
    const relative = path.relative(root, scope);
    const scopeInRepository = !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
    const listingRoot = scopeInRepository ? scope : root;
    const underListingRoot = path.relative(listingRoot, directory);
    if (path.isAbsolute(underListingRoot) || underListingRoot === '..' || underListingRoot.startsWith('..' + path.sep))
      return;
    if (!repositories.has(root)) repositories.set(root, repositoryEntries(root, listingRoot));
    const inventory = repositories.get(root);
    if (!inventory || !underListingRoot) return inventory?.entries;
    const prefix = underListingRoot.split(path.sep).join('/') + '/';
    const foundCase = inventory.directoryCases.get(foldedPrefix(prefix));
    // Git may spell a directory differently: old casing after a case-only rename, or another Unicode form.
    if (foundCase !== undefined && foundCase !== prefix) return;
    return entriesUnder(inventory.entries, prefix);
  };
}

export { listWorkingTree, workspaceGitEntries };
