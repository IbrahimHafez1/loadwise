// Stable finding ids let an agent or a script name one finding across runs. The id hashes the rule,
// the file and the flagged line's text, never the line number, so it survives edits above the
// finding.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createDeclarationPathReader } from '../../shared/analysis/declaration-path.js';
import type { Finding } from '../../shared/types.js';
import { relativePosix } from '../../shared/system/posix-path.js';

const idLength = 12;

type LineReader = (file: string, line: number | undefined) => string;
type FingerprintInput = Pick<Finding, 'file' | 'line' | 'ruleId'> & { target?: unknown };

function createLineReader(): LineReader {
  const files = new Map<string, string[]>();
  return function lineText(file, line) {
    const absolute = path.resolve(file);
    if (!files.has(absolute)) {
      let lines: string[] = [];
      try {
        lines = fs.readFileSync(absolute, 'utf8').split(/\r?\n/);
      } catch {
        // An unreadable file still gets an id from the rule and the path.
      }
      files.set(absolute, lines);
    }
    return (files.get(absolute)?.[(line ?? 0) - 1] ?? '').trim();
  };
}

function hashParts(parts: readonly string[]): string {
  return crypto.createHash('sha1').update(parts.join('\0')).digest('hex').slice(0, idLength);
}

function baseFindingId(finding: FingerprintInput, root: string, lineText: LineReader): string {
  // Live-database findings name a table instead of a source position.
  if (typeof finding.file !== 'string') return hashParts([finding.ruleId, String(finding.target ?? '')]);
  const relative = relativePosix(root, path.resolve(finding.file));
  return hashParts([finding.ruleId, relative, lineText(finding.file, finding.line)]);
}

// Identical findings on identical lines share a base hash. When the copies sit in differently named
// declarations, each id also hashes its declaration names, so it keeps naming the same copy when
// another copy is added above it. Copies the names cannot tell apart get -2, -3 and so on, in
// output order. A finding whose base is unique keeps the base as its id.
function disambiguateFindingIds(
  findings: Finding[],
  bases: readonly string[],
  absoluteFileOf: (finding: Finding) => string | undefined,
): Finding[] {
  const copies = new Map<string, number[]>();
  bases.forEach((base: string, index: number) => {
    const indexes = copies.get(base);
    if (indexes) indexes.push(index);
    else copies.set(base, [index]);
  });
  const requestedLines = new Map<string, Set<number>>();
  const filesByIndex = new Map<number, string>();
  for (const indexes of copies.values()) {
    if (indexes.length < 2) continue;
    for (const index of indexes) {
      const { line } = findings[index];
      const file = absoluteFileOf(findings[index]);
      if (file === undefined || line === undefined) continue;
      filesByIndex.set(index, file);
      const lines = requestedLines.get(file) ?? new Set<number>();
      lines.add(line);
      requestedLines.set(file, lines);
    }
  }
  const declarationPath = createDeclarationPathReader(requestedLines);
  const keys = [...bases];
  for (const [base, indexes] of copies) {
    if (indexes.length < 2) continue;
    const paths = indexes.map((index: number) => {
      const file = filesByIndex.get(index);
      return file === undefined ? [] : declarationPath(file, findings[index].line);
    });
    const pathTexts = paths.map((names: readonly string[]) => names.join('\0'));
    if (new Set(pathTexts).size < 2) continue;
    indexes.forEach((index: number, copy: number) => {
      keys[index] = hashParts([base, ...paths[copy]]);
    });
  }
  const seen = new Map<string, number>();
  findings.forEach((finding: Finding, index: number) => {
    const count = (seen.get(keys[index]) ?? 0) + 1;
    seen.set(keys[index], count);
    finding.id = count === 1 ? keys[index] : `${keys[index]}-${count}`;
  });
  return findings;
}

function assignFindingIds(findings: Finding[], root: string): Finding[] {
  const lineText = createLineReader();
  const bases = findings.map((finding: Finding) => {
    const base = baseFindingId(finding, root, lineText);
    return finding.fixSelectionKey === undefined ? base : hashParts([base, finding.fixSelectionKey]);
  });
  return disambiguateFindingIds(findings, bases, ({ file }: Finding) =>
    typeof file === 'string' ? path.resolve(file) : undefined,
  );
}

// The ids without declaration names or collision suffixes, which baselines record.
function findingBaseIds(
  findings: readonly FingerprintInput[],
  root: string,
  normalizedLine?: (file: string, line: number | undefined) => string | undefined,
): string[] {
  const rawLine = createLineReader();
  const lineText: LineReader = normalizedLine
    ? (file, line) => normalizedLine(file, line) ?? rawLine(file, line)
    : rawLine;
  return findings.map((finding) => baseFindingId(finding, root, lineText));
}

export { assignFindingIds, disambiguateFindingIds, findingBaseIds };
