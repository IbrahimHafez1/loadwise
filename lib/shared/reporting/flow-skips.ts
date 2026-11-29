import fs from 'node:fs';
import path from 'node:path';
import type { SkippedFile } from '../types.js';
import { recordSkippedFile } from './coverage-notes.js';

// A shebang, then comments only: where the `@flow` pragma sits.
const leadingComments = /^(?:#![^\n]*)?(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/;
const javaScript = /\.[cm]?jsx?$/i;
const typeScriptOnlySyntax = /can only be used in TypeScript files/;
// Opaque types, `declare export` and exact object types.
const flowOnlySyntax = /^\s*(?:(?:declare\s+)?(?:export\s+)?opaque\s+type\b|declare\s+export\b)|\{\||\|\}/;
// A reason holds `file(line,column)`, or starts with `line:column`.
const diagnosticLine = /\((\d+),\d+\)|^(\d+):\d+ /;

interface FlowSkips {
  count: number;
  flowconfigByFolder: Map<string, boolean>;
}

const flowSkips = new WeakMap<SkippedFile[], FlowSkips>();

function readSource(filename: string): string {
  try {
    return fs.readFileSync(filename, 'utf8');
  } catch {
    return '';
  }
}

// The pragma says the file may hold Flow types, not that this error comes from them: the diagnostic
// is TypeScript-only syntax, or the line it points at holds syntax only Flow has.
function isFlowPragmaFailure(filename: string, reason: string): boolean {
  const text = readSource(filename);
  if (!/@flow\b/.test(leadingComments.exec(text)?.[0] ?? '')) return false;
  if (typeScriptOnlySyntax.test(reason)) return true;
  const position = diagnosticLine.exec(reason);
  if (!position) return false;
  const line = Number(position[1] ?? position[2]);
  return flowOnlySyntax.test(text.split(/\r?\n/)[line - 1] ?? '');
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
// type syntax. Any other failure keeps its own path and diagnostic.
function isFlowFailure(filename: string, reason: string, flowconfigByFolder: Map<string, boolean>): boolean {
  if (!javaScript.test(filename)) return false;
  if (isFlowPragmaFailure(filename, reason)) return true;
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
  if (!isFlowFailure(filename, skipped.reason, state.flowconfigByFolder)) {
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
