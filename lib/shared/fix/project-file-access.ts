// The file access `--fix` gives a checker's applyFix. Every path must stay inside a project root, also after
// resolving links, a byte order mark is kept out of the matched text and written back, and each write replaces the
// file atomically so a crash or a full disk leaves either the old text or the new text.
import fs from 'node:fs';
import path from 'node:path';
import { writeResolvedFileAtomic } from '../system/atomic-write.js';
import { realTarget } from '../system/real-target.js';

const byteOrderMark = '\uFEFF';

interface ProjectFileAccess {
  assertCanFix(file: string): void;
  readFile(file: string): string;
  writeFile(file: string, text: string): void;
}

function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return Boolean(relative) && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// `base` is the folder fix paths are relative to: the project root for maint, the working directory for the
// checkers whose finding paths are relative to it. A run that names files in several projects has a root for each.
function projectFileAccess(roots: readonly string[], base = roots[0]): ProjectFileAccess {
  const limits = roots.map((root) => ({ root: path.resolve(root), realRoot: realTarget(path.resolve(root)) }));
  const marked = new Set<string>();
  function resolveSafe(file: string): { absolute: string; real: string } {
    if (file.includes('\0')) throw new Error('Invalid file path outside project root: ' + file);
    const absolute = path.resolve(base, file);
    // A file that does not exist yet resolves through its nearest existing folder.
    const real = realTarget(absolute);
    // The working directory can use the canonical spelling of a root supplied through an alias.
    const allowed = limits.some(
      ({ root, realRoot }) => (isInside(root, absolute) || isInside(realRoot, absolute)) && isInside(realRoot, real),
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
    readFile(file) {
      const { absolute, real } = resolveSafe(file);
      const text = fs.readFileSync(real, 'utf8');
      if (!text.startsWith(byteOrderMark)) return text;
      marked.add(absolute);
      return text.slice(1);
    },
    writeFile(file, text) {
      const { absolute, real } = resolveSafe(file);
      // A fix can create a file, such as a migration, in a folder that does not exist yet.
      fs.mkdirSync(path.dirname(real), { recursive: true });
      writeResolvedFileAtomic(real, (marked.has(absolute) ? byteOrderMark : '') + text);
    },
  };
}

export { projectFileAccess };
