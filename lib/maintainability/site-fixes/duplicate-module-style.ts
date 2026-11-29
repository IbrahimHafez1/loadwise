import path from 'node:path';
import { newlineOf, ts } from './helpers.js';
import type { SourceFile } from 'typescript';

const scriptFile = /\.[cm]?[jt]sx?$/i;
const camelStem = /^[a-z][a-z\d]*[A-Z][A-Za-z\d]*$/;
const separatedStem = /[-_]/;
const compilerDirective =
  /@ts-(?:no)?check\b|@ts-(?:ignore|expect-error)\b|@jsx(?:frag|importsource|runtime)?\b|^\/\/\/\s*<(?:reference|amd-)\b/im;
const licenseMarker = /(?:SPDX-License-Identifier\s*:|@license\b|\bcopyright\b)/i;

function moduleStem(helper: string, neighbors: readonly string[]): string {
  const stems = neighbors.filter((name) => scriptFile.test(name)).map((name) => name.split('.')[0]);
  if (stems.some((stem) => camelStem.test(stem)) && !stems.some((stem) => separatedStem.test(stem))) {
    return helper;
  }
  return helper.replaceAll(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
}

function occupiedModuleName(stem: string, neighbors: readonly string[]): string | undefined {
  const lower = stem.toLowerCase();
  return neighbors.find((name) => {
    const neighbor = name.toLowerCase();
    return neighbor === lower || neighbor.startsWith(lower + '.');
  });
}

function claimedModuleNames(folder: string, claimedModules?: ReadonlySet<string>): string[] {
  const names: string[] = [];
  const lowerFolder = folder.toLowerCase();
  for (const file of claimedModules ?? []) {
    if (path.posix.dirname(file).toLowerCase() === lowerFolder) names.push(path.posix.basename(file));
  }
  return names;
}

function leadingLicense(source: SourceFile): string | undefined {
  const { text } = source;
  const shebang = /^#![^\r\n]*/.exec(text);
  const start = shebang?.[0].length ?? 0;
  const comments = ts.getLeadingCommentRanges(text, start) ?? [];
  const groups: string[] = [];
  let group: string[] = [];
  let previousEnd = start;
  for (const comment of comments) {
    if (/\n[^\S\n]*\n/.test(text.slice(previousEnd, comment.pos))) {
      if (group.length) groups.push(group.join('\n'));
      group = [];
    }
    const content = text.slice(comment.pos, comment.end);
    // A comment that contains both a directive and a license cannot be copied intact.
    if (compilerDirective.test(content)) {
      if (licenseMarker.test(content)) return;
    } else {
      group.push(content);
    }
    previousEnd = comment.end;
  }
  if (group.length) groups.push(group.join('\n'));
  const firstNotice = groups.findIndex((entry) => licenseMarker.test(entry));
  // Later preamble paragraphs may continue the notice without another marker.
  return firstNotice < 0 ? '' : groups.slice(firstNotice).join('\n\n').replaceAll('\r\n', '\n');
}

// Reuse a file header only when all of the code being moved carries the same notice.
function sharedLicense(sources: readonly SourceFile[]): string | undefined {
  const [first, ...rest] = sources;
  const header = leadingLicense(first);
  if (header === undefined || rest.some((source) => leadingLicense(source) !== header)) return;
  const newline = newlineOf(first.text);
  return header ? header.replaceAll('\n', newline) + newline + newline : '';
}

export { claimedModuleNames, occupiedModuleName, moduleStem, sharedLicense };
