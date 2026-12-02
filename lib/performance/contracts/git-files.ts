// What changed since the comparison base, and the base's version of a file. Read-only git, no
// network.
import { git, mergeBaseSince } from '../migrations/enforce.js';

class OpenApiSymlinkError extends Error {
  constructor(file: string) {
    super(`symbolic links are unsupported: ${file}`);
  }
}

function splitNul(output: string) {
  return output.split('\0').filter(Boolean);
}

// Changed paths under `cwd`, relative to it with forward slashes. Renames count as a removal plus
// an addition.
function changedSince(ref: string, cwd: string) {
  const { base } = mergeBaseSince(ref, cwd);
  const entries = splitNul(
    git(['diff', '--name-status', '-z', '--no-renames', '--relative', '--end-of-options', base, '--', '.'], cwd),
  );
  const changed = new Set<string>();
  const deleted = new Set<string>();
  for (let index = 0; index + 1 < entries.length; index += 2) {
    (entries[index] === 'D' ? deleted : changed).add(entries[index + 1]);
  }
  for (const file of splitNul(git(['ls-files', '--others', '--exclude-standard', '-z'], cwd))) {
    changed.add(file);
    deleted.delete(file);
  }
  return { base, changed, deleted };
}

// Every tracked or untracked, not ignored, file under `cwd`.
function listProjectFiles(cwd: string) {
  return splitNul(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd));
}

// The file's text at the base commit, or null when it did not exist there.
function readAtBase(base: string, file: string, cwd: string) {
  try {
    return git(['show', `${base}:./${file}`], cwd);
  } catch {
    return null;
  }
}

function readOpenApiAtBase(base: string, file: string, cwd: string) {
  const treeEntry = git(['--literal-pathspecs', 'ls-tree', '-z', base, '--', file], cwd);
  if (!treeEntry) return null;
  if (treeEntry.startsWith('120000 ')) throw new OpenApiSymlinkError(file);
  if (!/^100(?:644|755) blob /.test(treeEntry))
    throw new Error(`OpenAPI document is not a regular file at the base: ${file}`);
  try {
    return git(['show', `${base}:./${file}`], cwd);
  } catch (cause) {
    throw new Error(`could not read OpenAPI document at the base: ${file}`, { cause });
  }
}

function insideNodeModules(file: string) {
  return file.split('/').includes('node_modules');
}

export { OpenApiSymlinkError, changedSince, insideNodeModules, listProjectFiles, readAtBase, readOpenApiAtBase };
