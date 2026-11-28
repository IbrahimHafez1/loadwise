import fs from 'node:fs';
import path from 'node:path';
import type { SkippedFile } from '../../shared/types.js';
import { recordSkippedFile } from './scan-outcome.js';

// A shebang, then comments only: where the `@flow` pragma sits.
const leadingComments = /^(?:#![^\n]*)?(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/;
const javaScript = /\.[cm]?jsx?$/i;
const typeScriptOnlySyntax = /can only be used in TypeScript files/;
const flowSkips = new WeakMap<SkippedFile[], number>();
const flowconfigByFolder = new Map<string, boolean>();

function hasFlowPragma(filename: string): boolean {
  let text: string;
  try {
    text = fs.readFileSync(filename, 'utf8');
  } catch {
    return false;
  }
  return /@flow\b/.test(leadingComments.exec(text)?.[0] ?? '');
}

// A `.flowconfig` in the folder or an ancestor, searching no higher than the repository root.
function underFlowconfig(folder: string): boolean {
  const known = flowconfigByFolder.get(folder);
  if (known !== undefined) return known;
  const parent = path.dirname(folder);
  const found =
    fs.existsSync(path.join(folder, '.flowconfig')) ||
    (!fs.existsSync(path.join(folder, '.git')) && parent !== folder && underFlowconfig(parent));
  flowconfigByFolder.set(folder, found);
  return found;
}

// Without a pragma, a file of a Flow project counts as Flow-typed only when what fails to parse is
// type syntax.
function isFlowSource(filename: string, reason: string): boolean {
  if (!javaScript.test(filename)) return false;
  if (hasFlowPragma(filename)) return true;
  return typeScriptOnlySyntax.test(reason) && underFlowconfig(path.dirname(path.resolve(filename)));
}

// A file that does not parse is listed like any skipped file, but the Flow-typed ones share the one
// note of noteFlowSkips instead of a note each.
function recordUnparsedFile(skippedFiles: SkippedFile[], skipped: SkippedFile, note: string, filename: string): void {
  if (!isFlowSource(filename, skipped.reason)) {
    recordSkippedFile(skippedFiles, skipped, note);
  } else if (!skippedFiles.some(({ file, reason }) => file === skipped.file && reason === skipped.reason)) {
    skippedFiles.push({ file: skipped.file, reason: skipped.reason });
    flowSkips.set(skippedFiles, (flowSkips.get(skippedFiles) ?? 0) + 1);
  }
}

function noteFlowSkips(skippedFiles: SkippedFile[]): void {
  const count = flowSkips.get(skippedFiles);
  if (!count) return;
  flowSkips.delete(skippedFiles);
  const files = count === 1 ? '1 Flow-typed file was' : `${count} Flow-typed files were`;
  console.error(`Note: ${files} skipped: Flow syntax is not supported. The JSON report lists them in skippedFiles.`);
}

export { noteFlowSkips, recordUnparsedFile };
