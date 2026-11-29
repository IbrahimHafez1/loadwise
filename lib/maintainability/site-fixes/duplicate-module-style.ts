import { newlineOf, ts } from './helpers.js';
import type { SourceFile } from 'typescript';

const scriptFile = /\.[cm]?[jt]sx?$/i;
const camelStem = /^[a-z][a-z\d]*[A-Z][A-Za-z\d]*$/;
const separatedStem = /[-_]/;
const licenseMarker = /(?:SPDX-License-Identifier\s*:|@license\b|\bcopyright\b)/i;

function moduleStem(helper: string, neighbors: readonly string[]): string {
  const stems = neighbors.filter((name) => scriptFile.test(name)).map((name) => name.split('.')[0]);
  if (stems.some((stem) => camelStem.test(stem)) && !stems.some((stem) => separatedStem.test(stem))) {
    return helper;
  }
  return helper.replaceAll(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
}

function moduleNameExists(stem: string, neighbors: readonly string[]): boolean {
  const lower = stem.toLowerCase();
  return neighbors.some((name) => {
    const neighbor = name.toLowerCase();
    return neighbor === lower || neighbor.startsWith(lower + '.');
  });
}

function leadingLicense(source: SourceFile): string {
  const { text } = source;
  const [first, ...rest] = ts.getLeadingCommentRanges(text, 0) ?? [];
  if (!first || text.slice(0, first.pos).trim()) return '';
  let end = first.end;
  for (const comment of rest) {
    if (/\n[^\S\n]*\n/.test(text.slice(end, comment.pos))) break;
    end = comment.end;
  }
  const header = text.slice(first.pos, end);
  return licenseMarker.test(header) ? header.replaceAll('\r\n', '\n') : '';
}

// Reuse a file header only when all of the code being moved carries the same notice.
function sharedLicense(sources: readonly SourceFile[]): string | undefined {
  const [first, ...rest] = sources;
  const header = leadingLicense(first);
  if (rest.some((source) => leadingLicense(source) !== header)) return;
  const newline = newlineOf(first.text);
  return header ? header.replaceAll('\n', newline) + newline + newline : '';
}

export { moduleNameExists, moduleStem, sharedLicense };
