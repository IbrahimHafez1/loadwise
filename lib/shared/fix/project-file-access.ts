// The file access `--fix` gives a checker's applyFix. Every path must stay inside a project root, also after
// resolving links, a byte order mark is kept out of the matched text and written back, and each write replaces the
// file atomically so a crash or a full disk leaves either the old text or the new text.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { renameWithRetry, temporarySibling, unlinkWithRetry } from '../system/atomic-write.js';
import { errorCode, errorMessage } from '../system/error-code.js';
import { isPathInside, isPathInsideOrEqual } from '../system/path-inside.js';
import { currentText, readBoundedFixText, readFixText } from './read-fix-text.js';
import { realTarget } from '../system/real-target.js';
import type { ProjectEdit } from '../types/fix-run.js';

const byteOrderMark = '\uFEFF';
// What `link` reports when a filesystem or a system policy does not allow hard links. Windows reports a volume
// without them, such as exFAT, as EISDIR.
const unavailableLinkErrors = new Set(['EACCES', 'EISDIR', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM']);

interface ProjectFileAccess {
  assertCanFix(file: string): void;
  resolveDirectory(directory: string): string;
  readSnapshotText(file: string, maximumBytes: number): string | undefined;
  readFile(file: string): string;
  writeFile(file: string, text: string): void;
}

// `base` is the folder fix paths are relative to: the project root for maint, the working directory for the
// checkers whose finding paths are relative to it. A run that names files in several projects has a root for each.
function projectFileAccess(roots: readonly string[], base = roots[0]): ProjectFileAccess {
  const limits = roots.map((root) => ({ root: path.resolve(root), realRoot: realTarget(path.resolve(root)) }));
  const marked = new Set<string>();
  // The text each file had when this run last read or wrote it, so a write refuses a file changed meanwhile.
  const knownText = new Map<string, string>();
  function resolveSafe(file: string, directory = false): { absolute: string; real: string } {
    if (file.includes('\0')) throw new Error('Invalid file path outside project root: ' + file);
    const absolute = path.resolve(base, file);
    // A file that does not exist yet resolves through its nearest existing folder.
    const real = realTarget(absolute);
    // The working directory can use the canonical spelling of a root supplied through an alias.
    const inside = (root: string, candidate: string) =>
      directory ? isPathInsideOrEqual(root, candidate) : isPathInside(root, candidate);
    const allowed = limits.some(
      ({ root, realRoot }) => (inside(root, absolute) || inside(realRoot, absolute)) && inside(realRoot, real),
    );
    if (!allowed) {
      throw new Error('Refusing to access file outside project root: ' + file);
    }
    // Fixes read their files before writing. Check the entire fix before any writes begin.
    const target = fs.lstatSync(real, { throwIfNoEntry: false });
    if (target?.isFile() && target.nlink > 1) throw new Error('Refusing to fix a hard-linked file: ' + file);
    if (!target && fs.lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Refusing to fix a dangling symbolic link: ' + file);
    }
    return { absolute, real };
  }
  return {
    assertCanFix: resolveSafe,
    resolveDirectory(directory) {
      const { real } = resolveSafe(directory, true);
      if (!fs.statSync(real).isDirectory()) throw new Error('Expected project directory: ' + directory);
      return real;
    },
    readSnapshotText(file, maximumBytes) {
      const { real } = resolveSafe(file);
      return readBoundedFixText(real, maximumBytes)?.replace(/^\uFEFF/, '');
    },
    readFile(file) {
      const { absolute, real } = resolveSafe(file);
      const text = readFixText(real);
      knownText.set(real, text);
      if (!text.startsWith(byteOrderMark)) return text;
      marked.add(absolute);
      return text.slice(1);
    },
    writeFile(file, text) {
      const { absolute, real } = resolveSafe(file);
      currentText(real); // Recheck the target before replacing it, including files created since the plan.
      // A fix can create a file, such as a migration, in a folder that does not exist yet.
      fs.mkdirSync(path.dirname(real), { recursive: true });
      const written = (marked.has(absolute) ? byteOrderMark : '') + text;
      writeVerifiedFile(real, written, () => {
        const known = knownText.get(real);
        if (realTarget(real) !== real || (known !== undefined && currentText(real) !== known))
          throw new Error('File changed while applying fixes: ' + file);
      });
      knownText.set(real, written);
    },
  };
}

// Replaces `real` through a temporary sibling. Each step takes the path again, so a folder swapped for a link after
// the checks would carry the write out of the project: the empty temporary file must resolve inside the checked
// folder before it receives any text, and `assertUnchanged` runs just before the rename.
function writeVerifiedFile(real: string, text: string, assertUnchanged: () => void): void {
  const existing = fs.lstatSync(real, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink()) throw new Error('Refusing to replace a symbolic link: ' + real);
  if (existing && existing.nlink > 1) throw new Error('Refusing to write a hard-linked file: ' + real);
  const temporary = temporarySibling(real);
  try {
    const descriptor = fs.openSync(temporary, 'wx', existing ? 0o600 : 0o666);
    try {
      if (realTarget(temporary) !== temporary) throw new Error('File changed while applying fixes: ' + real);
      fs.writeFileSync(descriptor, text);
      // The umask narrows the creation mode, so set the replaced file's exact bits.
      if (existing) fs.fchmodSync(descriptor, existing.mode & 0o7777);
    } finally {
      fs.closeSync(descriptor);
    }
    renameWithRetry(temporary, real, assertUnchanged);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

type StagedUpdate = ProjectEdit & { temporary: string };

// A hard link makes the complete staged file appear at once and never replaces an existing one. The exclusive copy
// used where links are unavailable does not replace one either. Returns whether the file was linked.
function publishNewFile(temporary: string, file: string): boolean {
  try {
    fs.linkSync(temporary, file);
    return true;
  } catch (error) {
    if (!unavailableLinkErrors.has(errorCode(error) ?? '')) throw error;
  }
  fs.copyFileSync(temporary, file, fs.constants.COPYFILE_EXCL);
  return false;
}

function assertCurrentTarget(file: string, expected: string | undefined): void {
  if (realTarget(file) !== file || currentText(file) !== expected)
    throw new Error('File changed while applying fixes: ' + file);
}

function assertRemovalTarget(file: string, expected: string): void {
  assertCurrentTarget(file, expected);
  if (fs.lstatSync(file).nlink !== 1) throw new Error('Refusing to remove a hard-linked file: ' + file);
}

function commitStagedUpdates(staged: readonly StagedUpdate[], written: StagedUpdate[]): void {
  for (const update of staged) {
    const { file, before, after, temporary } = update;
    let linked = false;
    if (before === undefined) {
      assertCurrentTarget(file, before);
      linked = publishNewFile(temporary, file);
    } else if (after === undefined) {
      assertRemovalTarget(file, before);
      unlinkWithRetry(file, () => assertRemovalTarget(file, before));
    } else renameWithRetry(temporary, file, () => assertCurrentTarget(file, before));
    written.push(update);
    // Drop the staged name at once: later fixes refuse a file with two names. A failure here rolls the run back.
    if (linked) unlinkWithRetry(temporary);
  }
}

function notifyRestored(onRestored: () => void): void {
  try {
    onRestored();
  } catch {
    // The failure that stopped the write is the one to report.
  }
}

// Stage the unified run's writes before replacing any file so a later failure can roll back earlier replacements.
function writeFixUpdates(
  updates: readonly ProjectEdit[],
  onCommit?: () => void,
  beforeWrite?: () => void,
  onRestored?: () => void,
): void {
  const staged: StagedUpdate[] = [];
  const written: StagedUpdate[] = [];
  try {
    for (const update of updates) {
      const { file, before } = update;
      assertCurrentTarget(file, before);
      if (before === undefined) fs.mkdirSync(path.dirname(file), { recursive: true });
      else fs.accessSync(file, fs.constants.W_OK);
      // Not temporarySibling: a fixed-length name still fits when the target's own name is near the filesystem limit.
      const temporary = path.join(path.dirname(file), '.loadwise-' + randomUUID() + '.tmp');
      const descriptor = fs.openSync(temporary, 'wx', before === undefined ? 0o666 : 0o600);
      staged.push({ ...update, temporary });
      try {
        fs.writeFileSync(descriptor, update.after ?? update.before);
        if (before !== undefined) fs.fchmodSync(descriptor, fs.statSync(file).mode);
      } finally {
        fs.closeSync(descriptor);
      }
    }
    beforeWrite?.();
    commitStagedUpdates(staged, written);
    onCommit?.();
  } catch (error) {
    const unrestored: string[] = [];
    for (const { file, before, after, temporary } of written.reverse()) {
      const assertStillApplied = (): void => assertCurrentTarget(file, after);
      try {
        assertStillApplied();
        if (before === undefined) unlinkWithRetry(file, assertStillApplied);
        else if (after === undefined) {
          publishNewFile(temporary, file);
        } else {
          const mode = fs.statSync(file).mode;
          const descriptor = fs.openSync(temporary, 'wx', mode);
          try {
            fs.writeFileSync(descriptor, before);
            // The umask narrows the creation mode, so set the exact bits again before the rename.
            fs.fchmodSync(descriptor, mode);
          } finally {
            fs.closeSync(descriptor);
          }
          renameWithRetry(temporary, file, assertStillApplied);
        }
      } catch {
        unrestored.push(file);
      }
    }
    if (!unrestored.length && onRestored) notifyRestored(onRestored);
    const detail = unrestored.length ? ' Review files that could not be restored: ' + unrestored.join(', ') : '';
    throw new Error(errorMessage(error) + detail);
  } finally {
    for (const { temporary } of staged) {
      try {
        fs.rmSync(temporary, { force: true });
      } catch (error) {
        console.error(`Could not remove ${temporary}: ${errorMessage(error)}`);
      }
    }
  }
}

export { currentText, projectFileAccess, writeFixUpdates };
