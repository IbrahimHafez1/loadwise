// Whether a path stays inside a workspace folder. Reads only need the lexical check; anything the
// server writes, or asks the editor to write, also resolves symbolic links, so a link inside the
// folder cannot send the write elsewhere.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readBoundedFixText } from '../shared/fix/read-fix-text.js';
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

function hasSeparatelyListedComponent(left: string, right: string): boolean {
  let leftPart = left;
  let rightPart = right;
  while (true) {
    const leftParent = path.dirname(leftPart);
    const rightParent = path.dirname(rightPart);
    const leftName = path.basename(leftPart);
    const rightName = path.basename(rightPart);
    if (leftName !== rightName) {
      const leftListed = fs.readdirSync(leftParent);
      const rightListed = leftParent === rightParent ? leftListed : fs.readdirSync(rightParent);
      if (leftListed.includes(leftName) && rightListed.includes(rightName)) return true;
    }
    if (leftParent === leftPart || rightParent === rightPart) return false;
    leftPart = leftParent;
    rightPart = rightParent;
  }
}

/** Compare alternate case spellings only when both names refer to the same native file. */
function samePathSpelling(left: string, right: string): boolean {
  if (left === right) return true;
  if (left.toLowerCase() !== right.toLowerCase()) return false;
  try {
    // A component spelled two ways and listed under each spelling is a separate entry (an alias
    // symlink or a distinct folder), not one folded name, wherever it sits in the path.
    if (hasSeparatelyListedComponent(left, right)) return false;
    const first = fs.statSync(left, { bigint: true });
    const second = fs.statSync(right, { bigint: true });
    return first.ino !== 0n && first.ino === second.ino && first.dev === second.dev;
  } catch {
    return false;
  }
}

/** Resolve `file` inside `rootPath`, returning `undefined` if it escapes (or equals `rootPath` unless `allowRoot`). */
function insideRoot(rootPath: string, file: string, allowRoot = false): string | undefined {
  const filename = path.resolve(rootPath, file);
  const relative = path.relative(rootPath, filename);
  if (
    (!allowRoot && !relative) ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  )
    return;
  return filename;
}

/** Read open editor text or bounded disk text for source-snapshot verification. */
function readEditorSnapshotText(
  openText: string | undefined,
  filename: string,
  maximumBytes: number,
): string | undefined {
  if (openText !== undefined) return openText.length <= maximumBytes ? openText : undefined;
  return readBoundedFixText(filename, maximumBytes);
}

// Windows paths compare case-insensitively, and editors spell drive letters differently.
function fileKey(filename: string): string {
  const resolved = path.resolve(filename);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function filenameOf(uri: string): string | undefined {
  if (!uri.startsWith('file:')) return;
  try {
    return fileURLToPath(uri);
  } catch {
    return undefined;
  }
}

export { fileKey, filenameOf, insideRoot, isInside, isRealPathInside, readEditorSnapshotText, samePathSpelling };
