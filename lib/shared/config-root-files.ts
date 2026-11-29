import path from 'node:path';
import { terminalSafe } from './system/terminal-safe.js';

const lineBreaks = /[\r\n\u{85}\u{2028}\u{2029}]/gu;

// The note is one line, so a break in either path is shown as an escape; `terminalSafe` alone keeps
// the breaks that multiline output needs.
function escapeLineBreak(lineBreak: string): string {
  if (lineBreak === '\r') return '\\r';
  if (lineBreak === '\n') return '\\n';
  return `\\u${lineBreak.charCodeAt(0).toString(16).padStart(4, '0')}`;
}

// A config's `files` entry that does not exist leaves the program without it, as a missing package
// base leaves its settings out; `noted` keeps the note to one per missing file. Both engines load
// this, so it imports no compiler.
function existingRootFiles(
  config: string,
  fileNames: readonly string[],
  fileExists: (filename: string) => boolean,
  noted: Set<string>,
): string[] {
  return fileNames.filter((filename) => {
    if (fileExists(filename)) return true;
    if (!noted.has(filename)) {
      noted.add(filename);
      const note = `Note: ${filename}, listed in the "files" of ${path.resolve(config)}, does not exist; checked the project without it.`;
      console.error(terminalSafe(note.replaceAll(lineBreaks, escapeLineBreak)));
    }
    return false;
  });
}

export { existingRootFiles };
