import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

type GitEntrySource = (directory: string) => readonly string[] | undefined;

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

function repositoryEntries(root: string): string[] | undefined {
  const top = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  if (top.status !== 0 || path.normalize(top.stdout.replace(/\r?\n$/, '')) !== root) return;
  const result = listWorkingTree(root);
  // A warning can mean one directory was unreadable. Keep the original per-directory behavior.
  if (result.status === 0 && !result.stderr && (!result.stdout || result.stdout.endsWith('\0'))) {
    return result.stdout.split('\0').filter(Boolean).sort();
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
function workspaceGitEntries(): GitEntrySource {
  const repositories = new Map<string, string[] | undefined>();
  return (absolute) => {
    if (gitLocationOverrides.some((name) => process.env[name] !== undefined)) return;
    const directory = path.resolve(absolute);
    const root = repositoryCandidate(directory);
    if (!root) return;
    if (!repositories.has(root)) repositories.set(root, repositoryEntries(root));
    const entries = repositories.get(root);
    if (!entries || directory === root) return entries;
    const prefix = path.relative(root, directory).split(path.sep).join('/') + '/';
    return entriesUnder(entries, prefix);
  };
}

export { listWorkingTree, workspaceGitEntries };
export type { GitEntrySource };
