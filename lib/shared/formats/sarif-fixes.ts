import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isRecord } from '../system/is-record.js';
import type { FindingFix } from '../types.js';
import type { RanReportEntry, RepositoryPath } from '../types/report-formats.js';

const byteOrderMark = '\uFEFF';
const maxSourceBytes = 1 << 20;
const maxReportSourceBytes = 8 * maxSourceBytes;
const maxReportSourceFiles = 256;
const lineBreak = /[\r\n\u2028\u2029]/u;

function createFixReadBudget() {
  return { bytes: maxReportSourceBytes, files: maxReportSourceFiles, exhausted: false };
}

type FixReadBudget = ReturnType<typeof createFixReadBudget>;

interface FixSource {
  path: string;
  uriPath: string;
  sha256: string;
  lines: string[];
}

interface VerifiedChange {
  source: FixSource;
  deletedRegion: { startLine: number; startColumn: number; endColumn: number };
  insertedContent?: { text: string };
}

interface VerifiedFix {
  description?: { text: string };
  changes: VerifiedChange[];
}

interface TouchedLines {
  file: string;
  first: number;
  last: number;
}

interface FixProposal {
  fix: VerifiedFix | undefined;
  touched: TouchedLines[];
}

function isInDirectory(relative: string): boolean {
  return Boolean(relative) && !path.isAbsolute(relative) && !relative.split(/[\\/]/).some((part) => part === '..');
}

function readVerifiedBytes(descriptor: number, size: number, budget: FixReadBudget): Buffer | undefined {
  // Reserve an extra byte to detect a file that grew after opening without reading the new content.
  const capacity = size + 1;
  if (capacity > budget.bytes) {
    budget.exhausted = true;
    return;
  }
  budget.bytes -= capacity;
  const bytes = Buffer.allocUnsafe(capacity);
  let offset = 0;
  while (offset < capacity) {
    const count = fs.readSync(descriptor, bytes, offset, capacity - offset, null);
    if (count === 0) break;
    offset += count;
  }
  if (offset === size) return bytes.subarray(0, size);
}

function readSource(file: string, budget: FixReadBudget): Buffer | undefined {
  const stat = fs.lstatSync(file, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || stat.size > maxSourceBytes) return;
  const descriptor = fs.openSync(
    file,
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0),
  );
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (
      !opened.isFile() ||
      opened.nlink !== 1n ||
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino ||
      opened.size > maxSourceBytes ||
      fs.realpathSync.native(file) !== file
    )
      return;
    return readVerifiedBytes(descriptor, Number(opened.size), budget);
  } finally {
    fs.closeSync(descriptor);
  }
}

function sourceReader(root: string, projectDirectory: string, repositoryPath: RepositoryPath, budget: FixReadBudget) {
  const project = path.resolve(projectDirectory);
  const sources = new Map<string, FixSource | undefined>();
  function read(file: string): FixSource | undefined {
    if (budget.exhausted) return;
    const absolute = path.resolve(root, file);
    try {
      const canonicalProject = fs.realpathSync.native(project);
      if (!isInDirectory(path.relative(project, absolute)) && !isInDirectory(path.relative(canonicalProject, absolute)))
        return;
      const real = fs.realpathSync.native(absolute);
      if (!isInDirectory(path.relative(canonicalProject, real))) return;
      if (sources.has(real)) return sources.get(real);
      const uriPath = repositoryPath(real);
      // Never publish a replacement against repository internals or a relative URI that can escape.
      if (!isInDirectory(uriPath) || uriPath.split('/').some((part) => part.toLowerCase() === '.git')) return;
      if (budget.files === 0) {
        budget.exhausted = true;
        return;
      }
      budget.files--;
      const bytes = readSource(real, budget);
      let source: FixSource | undefined;
      if (bytes && isUtf8(bytes)) {
        const text = bytes.toString('utf8');
        if (!text.includes('\0') && !/[\u2028\u2029]|\r(?!\n)/u.test(text)) {
          source = {
            path: real,
            uriPath,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            lines: text.split(/\r?\n/),
          };
        }
      }
      sources.set(real, source);
      return source;
    } catch {
      // Suggested fixes are optional when the target is unreadable or changed.
      return undefined;
    }
  }
  return read;
}

function isLowSurrogate(value: number): boolean {
  return value >= 0xdc00 && value <= 0xdfff;
}

// Trim the shared prefix and suffix without splitting a Unicode code point.
function changedColumns(before: string, after: string) {
  let start = 0;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (start < beforeEnd && start < afterEnd && before[start] === after[start]) start++;
  if (isLowSurrogate(before.charCodeAt(start)) || isLowSurrogate(after.charCodeAt(start))) start--;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  if (isLowSurrogate(before.charCodeAt(beforeEnd)) || isLowSurrogate(after.charCodeAt(afterEnd))) {
    beforeEnd++;
    afterEnd++;
  }
  return { start, beforeEnd, afterEnd };
}

function verifyChange(change: unknown, read: (file: string) => FixSource | undefined): VerifiedChange | undefined {
  if (!isRecord(change)) return;
  const { file, create, line, before, after } = change;
  if (
    create ||
    typeof file !== 'string' ||
    !file ||
    typeof line !== 'number' ||
    !Number.isSafeInteger(line) ||
    line < 1 ||
    typeof before !== 'string' ||
    !before ||
    typeof after !== 'string' ||
    before === after ||
    lineBreak.test(before) ||
    lineBreak.test(after) ||
    !after.isWellFormed() ||
    after.includes('\0')
  )
    return;
  const source = read(file);
  const current = source?.lines[line - 1];
  if (!source || current === undefined) return;
  if (line === 1 && before.startsWith(byteOrderMark) !== after.startsWith(byteOrderMark)) return;
  const sourceHasBom = line === 1 && current.startsWith(byteOrderMark);
  const changeHasBom = sourceHasBom && before.startsWith(byteOrderMark);
  const sourceLine = sourceHasBom ? current.slice(byteOrderMark.length) : current;
  const preimage = changeHasBom ? before.slice(byteOrderMark.length) : before;
  const replacement = changeHasBom ? after.slice(byteOrderMark.length) : after;
  if (sourceLine !== preimage || !preimage) return;
  const { start, beforeEnd, afterEnd } = changedColumns(preimage, replacement);
  const inserted = replacement.slice(start, afterEnd);
  return {
    source,
    deletedRegion: { startLine: line, startColumn: start + 1, endColumn: beforeEnd + 1 },
    ...(inserted && { insertedContent: { text: inserted } }),
  };
}

function verifyFix(
  fix: FindingFix | undefined,
  read: (file: string) => FixSource | undefined,
): VerifiedFix | undefined {
  if (!Array.isArray(fix?.changes) || !fix.changes.length || fix.requiresReview) return;
  const changes: VerifiedChange[] = [];
  for (const change of fix.changes) {
    const verified = verifyChange(change, read);
    if (!verified) return;
    changes.push(verified);
  }
  return { ...(typeof fix.note === 'string' && fix.note && { description: { text: fix.note } }), changes };
}

function touchedLines(change: unknown, read: (file: string) => FixSource | undefined): TouchedLines | undefined {
  if (!isRecord(change)) return;
  const { file, line, before, create } = change;
  if (typeof file !== 'string' || !file || typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) return;
  if (typeof before !== 'string') return;
  const source = read(file);
  if (!source) return;
  return {
    file: source.path,
    first: create ? 1 : line,
    last: create ? Infinity : line + before.split('\n').length - 1,
  };
}

function proposeFixes(entry: RanReportEntry, repositoryPath: RepositoryPath, budget: FixReadBudget): FixProposal[] {
  const read = sourceReader(entry.root, entry.repositoryDirectory ?? entry.root, repositoryPath, budget);
  return entry.report.findings.map(({ fix }) => {
    const verified = verifyFix(fix, read);
    const changes = Array.isArray(fix?.changes) ? fix.changes : [];
    const touched = verified
      ? verified.changes.map(({ source, deletedRegion }) => ({
          file: source.path,
          first: deletedRegion.startLine,
          last: deletedRegion.startLine,
        }))
      : changes.map((change) => touchedLines(change, read)).filter((range) => range !== undefined);
    return { fix: verified, touched };
  });
}

// Reserve preimage lines even for fixes that require review or cannot be represented in SARIF.
function conflictingFixes(proposals: readonly FixProposal[]): Set<VerifiedFix> {
  const byFile = new Map<string, { first: number; last: number; fix: VerifiedFix | undefined }[]>();
  const conflicts = new Set<VerifiedFix>();
  for (const { fix, touched } of proposals) {
    for (const { file, first, last } of touched) {
      const key = process.platform === 'win32' ? file.toLowerCase() : file;
      const ranges = byFile.get(key) ?? [];
      ranges.push({ first, last, fix });
      byFile.set(key, ranges);
    }
  }
  for (const ranges of byFile.values()) {
    // Sorted starts make the furthest prior end sufficient to detect an overlap.
    ranges.sort((left, right) => left.first - right.first);
    let furthest = ranges[0];
    for (let index = 1; index < ranges.length; index++) {
      const current = ranges[index];
      const overlaps = current.first <= furthest.last;
      if (overlaps && furthest.fix) conflicts.add(furthest.fix);
      if (overlaps && current.fix) conflicts.add(current.fix);
      if (current.last > furthest.last) furthest = current;
    }
  }
  return conflicts;
}

export { conflictingFixes, createFixReadBudget, proposeFixes };
export type { VerifiedFix, VerifiedChange };
