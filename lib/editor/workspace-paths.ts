// Whether a path stays inside a workspace folder. Reads only need the lexical check; anything the
// server writes, or asks the editor to write, also resolves symbolic links, so a link inside the
// folder cannot send the write elsewhere.
import path from 'node:path';
import fs from 'node:fs';
import { realTarget } from '../shared/system/real-target.js';

function isInside(root: string, filename: string): boolean {
  const relative = path.relative(root, filename);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

/** Whether `filename`, with every link on its path resolved, is inside the real folder `root`. */
function isRealPathInside(root: string, filename: string): boolean {
  if (!isInside(root, filename)) return false;
  try {
    return isInside(realTarget(root), realTarget(filename));
  } catch {
    // A link loop or an unreadable folder: the target cannot be shown to stay inside.
    return false;
  }
}

/** Compare alternate case spellings only when both names refer to the same native file. */
function samePathSpelling(left: string, right: string): boolean {
  if (left === right) return true;
  if (left.toLowerCase() !== right.toLowerCase()) return false;
  try {
    // Both spellings listed in one directory are separate entries (an alias symlink), not one folded name.
    const directory = path.dirname(left);
    if (directory === path.dirname(right)) {
      const listed = fs.readdirSync(directory);
      if (listed.includes(path.basename(left)) && listed.includes(path.basename(right))) return false;
    }
    const first = fs.statSync(left, { bigint: true });
    const second = fs.statSync(right, { bigint: true });
    return first.ino !== 0n && first.ino === second.ino && first.dev === second.dev;
  } catch {
    return false;
  }
}

export { isInside, isRealPathInside, samePathSpelling };
