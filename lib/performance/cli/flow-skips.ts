import fs from 'node:fs';
import path from 'node:path';
import type { SkippedFile } from '../../shared/types.js';
import { recordSkippedFile } from './scan-outcome.js';

// A shebang, then comments only: where the `@flow` pragma sits.
const leadingComments = /^(?:#![^\n]*)?(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/;
const javaScript = /\.[cm]?jsx?$/i;
const typeScriptOnlySyntax = /can only be used in TypeScript files/;

interface FlowSkips {
  count: number;
  flowconfigByFolder: Map<string, boolean>;
}

const flowSkips = new WeakMap<SkippedFile[], FlowSkips>();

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
function underFlowconfig(folder: string, flowconfigByFolder: Map<string, boolean>): boolean {
  const known = flowconfigByFolder.get(folder);
  if (known !== undefined) return known;
  const parent = path.dirname(folder);
  const found =
    fs.existsSync(path.join(folder, '.flowconfig')) ||
    (!fs.existsSync(path.join(folder, '.git')) && parent !== folder && underFlowconfig(parent, flowconfigByFolder));
  flowconfigByFolder.set(folder, found);
  return found;
}

// Without a pragma, a file of a Flow project counts as Flow-typed only when what fails to parse is
// type syntax.
function isFlowSource(filename: string, reason: string, flowconfigByFolder: Map<string, boolean>): boolean {
  if (!javaScript.test(filename)) return false;
  if (hasFlowPragma(filename)) return true;
  return typeScriptOnlySyntax.test(reason) && underFlowconfig(path.dirname(path.resolve(filename)), flowconfigByFolder);
}

// A file that does not parse is listed like any skipped file, but the Flow-typed ones share the one
// note of noteFlowSkips instead of a note each.
function recordUnparsedFile(skippedFiles: SkippedFile[], skipped: SkippedFile, note: string, filename: string): void {
  let state = flowSkips.get(skippedFiles);
  if (!state) {
    state = { count: 0, flowconfigByFolder: new Map() };
    flowSkips.set(skippedFiles, state);
  }
  if (!isFlowSource(filename, skipped.reason, state.flowconfigByFolder)) {
    recordSkippedFile(skippedFiles, skipped, note);
  } else if (!skippedFiles.some(({ file, reason }) => file === skipped.file && reason === skipped.reason)) {
    skippedFiles.push({ file: skipped.file, reason: skipped.reason });
    state.count += 1;
  }
}

function noteFlowSkips(skippedFiles: SkippedFile[]): void {
  const state = flowSkips.get(skippedFiles);
  flowSkips.delete(skippedFiles);
  const count = state?.count;
  if (!count) return;
  const files = count === 1 ? '1 Flow-typed file was' : `${count} Flow-typed files were`;
  console.error(`Note: ${files} skipped: Flow syntax is not supported. The JSON report lists them in skippedFiles.`);
}

export { noteFlowSkips, recordUnparsedFile };
