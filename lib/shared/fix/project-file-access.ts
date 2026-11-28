// The file access `--fix` gives a checker's applyFix. Every path must stay inside a project root, also after
// resolving links, a byte order mark is kept out of the matched text and written back, and each write replaces the
// file atomically so a crash or a full disk leaves either the old text or the new text.
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../system/atomic-write.js';
import { realTarget } from '../system/real-target.js';

const byteOrderMark = '\uFEFF';

interface ProjectFileAccess {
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
  function resolveSafe(file: string): string {
    if (file.includes('\0')) throw new Error('Invalid file path outside project root: ' + file);
    const absolute = path.resolve(base, file);
    // A file that does not exist yet resolves through its nearest existing folder.
    const real = realTarget(absolute);
    if (!limits.some(({ root, realRoot }) => isInside(root, absolute) && isInside(realRoot, real))) {
      throw new Error('Refusing to access file outside project root: ' + file);
    }
    return absolute;
  }
  return {
    readFile(file) {
      const absolute = resolveSafe(file);
      const text = fs.readFileSync(absolute, 'utf8');
      if (!text.startsWith(byteOrderMark)) return text;
      marked.add(absolute);
      return text.slice(1);
    },
    writeFile(file, text) {
      const absolute = resolveSafe(file);
      // A fix can create a file, such as a migration, in a folder that does not exist yet.
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      writeFileAtomic(absolute, (marked.has(absolute) ? byteOrderMark : '') + text);
    },
  };
}

export { projectFileAccess };
