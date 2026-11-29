import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as ts from 'typescript';
import { applyFix } from '../../editor/apply-fix.js';
import { renameWithRetry } from '../system/atomic-write.js';
import { realTarget } from '../system/real-target.js';
import { introducedSyntaxError, refusalReason } from './fix-safety.js';
import { errorCode, errorMessage } from '../system/error-code.js';
import { formatUpdates } from './fix-presentation.js';
import { coalesceImportChanges, isPureImportChange } from './fix-imports.js';
import { checkStagedTypes } from './fix-typecheck.js';
import type { Declaration, Node } from 'typescript';
import type { Finding, FixChange } from '../types.js';
import type { FileUpdate, FixableFinding, UpdateHunk } from '../types/fix-run.js';

const MAX_FIX_PASSES = 4;
const byteOrderMark = '\uFEFF';

interface StagedUpdate extends FileUpdate {
  temporary: string;
}

export interface RefusedFinding {
  finding: Finding;
  reason: string;
}

interface StagedFixes {
  updates: FileUpdate[];
  refusals: Map<string, string>;
  hunksByFile: Map<string, UpdateHunk[]>;
}

interface AppliedFileEdits {
  before: string[];
  after: string[];
  hunks: UpdateHunk[];
}

interface Split {
  kept: FixableFinding[];
  refused: RefusedFinding[];
}

interface ChangeRange {
  file: string;
  first: number;
  last: number;
  key: string;
  change: FixChange;
}

interface ClaimedRange extends ChangeRange {
  finding: FixableFinding;
}

export interface WrittenFixes {
  applied: FixableFinding[];
  refused: RefusedFinding[];
  changedFiles: number;
  updates: FileUpdate[];
}

function hasFix(finding: Finding): finding is FixableFinding {
  return Boolean(finding.fix);
}

function currentText(filename: string): string | undefined {
  try {
    return fs.readFileSync(filename, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

function withoutByteOrderMark(text: string): string {
  return text.startsWith(byteOrderMark) ? text.slice(1) : text;
}

function matchingChange(change: FixChange): FixChange {
  if (change.create || change.line !== 1 || !change.before.startsWith(byteOrderMark)) return change;
  return { ...change, before: withoutByteOrderMark(change.before), after: withoutByteOrderMark(change.after) };
}

const changeKey = (file: string, change: FixChange): string =>
  JSON.stringify([file, change.line, change.before, change.after, Boolean(change.create)]);

export function hunkRange(change: FixChange): [number, number] {
  return change.create ? [1, Infinity] : [change.line, change.line + change.before.split('\n').length - 1];
}

function collectChanges(findings: readonly FixableFinding[], directory: string): FixChange[] {
  const root = fs.realpathSync.native(directory);
  const changes = new Map<string, FixChange>();
  for (const finding of findings) {
    for (const change of finding.fix.changes) {
      const file = realTarget(path.resolve(directory, change.file));
      const relative = path.relative(root, file);
      if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error(`Fix #${finding.id} targets a file outside the current project: ${change.file}`);
      }
      const matching = matchingChange(change);
      changes.set(changeKey(file, matching), { ...matching, file });
    }
  }
  return [...changes.values()];
}

function validateSource(file: string, text: string): void {
  if (!/\.[cm]?[jt]sx?$/i.test(file)) return;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  ts.bindSourceFile(source, {});
  const [diagnostic] = source.bindDiagnostics ?? [];
  if (diagnostic)
    throw new Error(`${file}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')} No fixes applied.`);
  const hasBody = (declaration: Declaration): boolean =>
    (ts.isFunctionDeclaration(declaration) ||
      ts.isMethodDeclaration(declaration) ||
      ts.isConstructorDeclaration(declaration)) &&
    Boolean(declaration.body);
  function duplicateImplementation(node: Node): string | undefined {
    if (
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)) &&
      node.body &&
      (node.symbol?.declarations?.filter((declaration) => declaration.kind === node.kind && hasBody(declaration))
        .length ?? 0) > 1
    ) {
      return node.name?.getText(source) ?? 'constructor';
    }
    return ts.forEachChild(node, duplicateImplementation);
  }
  const duplicate = duplicateImplementation(source);
  if (duplicate) throw new Error(`${file}: duplicate implementation of ${duplicate}. No fixes applied.`);
}

function commitStagedUpdates(staged: readonly StagedUpdate[], written: StagedUpdate[]): void {
  for (const update of staged) {
    const { file, before, temporary } = update;
    if (currentText(file) !== before || realTarget(file) !== file)
      throw new Error('File changed while applying fixes: ' + file);
    if (before === undefined) fs.copyFileSync(temporary, file, fs.constants.COPYFILE_EXCL);
    else renameWithRetry(temporary, file);
    written.push(update);
  }
}

function writeUpdates(updates: readonly FileUpdate[]): void {
  const staged: StagedUpdate[] = [];
  const written: StagedUpdate[] = [];
  try {
    for (const update of updates) {
      const { file, before } = update;
      if (currentText(file) !== before || realTarget(file) !== file)
        throw new Error('File changed while applying fixes: ' + file);
      if (before === undefined) fs.mkdirSync(path.dirname(file), { recursive: true });
      else fs.accessSync(file, fs.constants.W_OK);
      const temporary = path.join(path.dirname(file), '.loadwise-' + randomUUID() + '.tmp');
      const descriptor = fs.openSync(temporary, 'wx');
      staged.push({ ...update, temporary });
      try {
        fs.writeFileSync(descriptor, update.after);
        if (before !== undefined) fs.fchmodSync(descriptor, fs.statSync(file).mode);
      } finally {
        fs.closeSync(descriptor);
      }
    }
    commitStagedUpdates(staged, written);
  } catch (error) {
    const unrestored: string[] = [];
    for (const { file, before, after, temporary } of written.reverse()) {
      try {
        if (realTarget(file) !== file || currentText(file) !== after) unrestored.push(file);
        else if (before === undefined) fs.unlinkSync(file);
        else {
          fs.writeFileSync(temporary, before, { flag: 'wx', mode: fs.statSync(file).mode });
          renameWithRetry(temporary, file);
        }
      } catch {
        unrestored.push(file);
      }
    }
    const detail = unrestored.length ? ' Review files that could not be restored: ' + unrestored.join(', ') : '';
    throw new Error(errorMessage(error) + detail);
  } finally {
    for (const { temporary } of staged) {
      try {
        fs.rmSync(temporary, { force: true });
      } catch (error) {
        console.error(`Could not remove ${temporary}: ${errorMessage(error)}`);
      }
    }
  }
}

function stageFixes(
  findings: readonly FixableFinding[],
  directory: string,
  virtualFiles: ReadonlyMap<string, string>,
): StagedFixes {
  const readText = (file: string): string | undefined => virtualFiles.get(file) ?? currentText(file);
  const matchingText = (file: string): string | undefined => {
    const text = readText(file);
    return text === undefined ? text : withoutByteOrderMark(text);
  };
  const changes = coalesceImportChanges(collectChanges(findings, directory), matchingText);
  const originals = new Map<string, string | undefined>();
  const updates: FileUpdate[] = [];
  const refusals = new Map<string, string>();
  const hunksByFile = new Map<string, UpdateHunk[]>();
  function capture(change: FixChange): void {
    const hunks = hunksByFile.get(change.file) ?? [];
    hunksByFile.set(change.file, hunks);
    hunks.push({
      key: changeKey(change.file, change),
      row: change.line - 1,
      removed: change.create ? 0 : change.before.split('\n').length,
      added: change.after.split('\n').length,
    });
  }
  const result = changes.length
    ? applyFix(
        { changes },
        {
          readFile(file: string): string | undefined {
            const text = readText(file);
            originals.set(file, text);
            return text === undefined ? text : withoutByteOrderMark(text);
          },
          writeFile(file: string, text: string): void {
            const before = originals.get(file);
            const after = before?.startsWith(byteOrderMark) ? byteOrderMark + text : text;
            const syntaxError = introducedSyntaxError(file, before, after);
            if (syntaxError) {
              refusals.set(file, refusalReason(file, syntaxError));
              return;
            }
            validateSource(file, after);
            updates.push({ file, before, after });
          },
        },
        { exactLocation: true, capture },
      )
    : undefined;
  if (result?.error)
    throw new Error(result.error + '. No fixes applied. Run loadwise check to choose individual fixes.');
  return { updates, refusals, hunksByFile };
}

function splitRefused(
  findings: readonly FixableFinding[],
  directory: string,
  refusals: ReadonlyMap<string, string>,
): Split {
  const kept: FixableFinding[] = [];
  const refused: RefusedFinding[] = [];
  for (const finding of findings) {
    const files = finding.fix.changes.map((change: FixChange) => realTarget(path.resolve(directory, change.file)));
    const blocked = files.find((file: string) => refusals.has(file));
    const reason = blocked === undefined ? undefined : refusals.get(blocked);
    if (reason !== undefined) refused.push({ finding, reason });
    else kept.push(finding);
  }
  return { kept, refused };
}

function splitCreateConflicts(findings: readonly FixableFinding[], directory: string): Split {
  const owners = new Map<string, { finding: FixableFinding; key: string }>();
  for (const finding of findings) {
    for (const change of finding.fix.changes) {
      if (!change.create) continue;
      const file = realTarget(path.resolve(directory, change.file));
      if (!owners.has(file)) owners.set(file, { finding, key: changeKey(file, change) });
    }
  }
  const kept: FixableFinding[] = [];
  const refused: RefusedFinding[] = [];
  for (const finding of findings) {
    const conflict = finding.fix.changes
      .map((change) => ({ change, file: realTarget(path.resolve(directory, change.file)) }))
      .find(({ change, file }) => {
        const owner = owners.get(file);
        return owner && owner.finding !== finding && changeKey(file, change) !== owner.key;
      });
    const owner = conflict ? owners.get(conflict.file) : undefined;
    if (!conflict || !owner) kept.push(finding);
    else {
      refused.push({
        finding,
        reason: `#${owner.finding.id} creates ${conflict.change.file} in this run; run the fix again after it`,
      });
    }
  }
  return { kept, refused };
}

function changeRanges(finding: FixableFinding, directory: string): ChangeRange[] {
  return finding.fix.changes
    .filter((change: FixChange) => !change.create)
    .map(matchingChange)
    .map((change: FixChange): ChangeRange => {
      const file = realTarget(path.resolve(directory, change.file));
      const [first, last] = hunkRange(change);
      return { file, first, last, key: changeKey(file, change), change };
    });
}

function rangesConflict(first: ChangeRange, second: ChangeRange): boolean {
  return (
    first.key !== second.key &&
    first.first <= second.last &&
    second.first <= first.last &&
    !(isPureImportChange(first.change) && isPureImportChange(second.change))
  );
}

function carriesEarlierEdit(outer: ChangeRange, inner: ChangeRange): boolean {
  if (outer.first > inner.first || outer.last < inner.last) return false;
  const before = outer.change.before.split(/\r?\n/);
  const after = outer.change.after.split(/\r?\n/);
  if (after.length <= before.length) return false;
  const hunk = { key: outer.key, row: 0, removed: before.length, added: after.length };
  const relativeInner = { ...inner.change, line: inner.first - outer.first + 1 };
  return relocateChange(relativeInner, { before, after, hunks: [hunk] }) !== undefined;
}

function wrapperPriority(ranges: readonly ChangeRange[], earlier: ReadonlyMap<string, ChangeRange[]>): number {
  if (!ranges.some((range) => range.change.after.split('\n').length > range.last - range.first + 1)) return 0;
  let widest = 0;
  for (const range of ranges) {
    for (const previous of earlier.get(range.file) ?? []) {
      if (!rangesConflict(range, previous)) continue;
      if (!carriesEarlierEdit(range, previous)) return 0;
      widest = Math.max(widest, range.last - range.first + 1);
    }
  }
  return widest;
}

// Keep scan order for conflicts unless a wrapper can carry every earlier edit it overlaps. The
// wrapper then runs first so its preserved hunks can be relocated for the next pass.
function splitOverlapConflicts(findings: readonly FixableFinding[], directory: string): Split {
  const claimed = new Map<string, ClaimedRange[]>();
  const earlier = new Map<string, ChangeRange[]>();
  const refusedFindings = new Set<FixableFinding>();
  const refused: RefusedFinding[] = [];
  const claimOrder = findings
    .map((finding) => {
      const ranges = changeRanges(finding, directory);
      const priority = wrapperPriority(ranges, earlier);
      for (const range of ranges) {
        const seen = earlier.get(range.file) ?? [];
        if (!earlier.has(range.file)) earlier.set(range.file, seen);
        seen.push(range);
      }
      return { finding, ranges, priority };
    })
    .sort((left, right) => right.priority - left.priority);
  for (const { finding, ranges } of claimOrder) {
    const overlap = (range: ChangeRange): ClaimedRange | undefined =>
      claimed.get(range.file)?.find((owner) => rangesConflict(owner, range));
    const conflict = ranges.map((range) => ({ range, owner: overlap(range) })).find((entry) => entry.owner);
    if (conflict?.owner) {
      refusedFindings.add(finding);
      refused.push({
        finding,
        reason: `#${conflict.owner.finding.id} changes ${conflict.range.change.file}:${conflict.range.first} in this run; run the fix again after it`,
      });
      continue;
    }
    for (const range of ranges) {
      const owned = claimed.get(range.file) ?? [];
      claimed.set(range.file, owned);
      owned.push({ ...range, finding });
    }
  }
  return { kept: findings.filter((finding) => !refusedFindings.has(finding)), refused };
}

function showFormattedChanges(
  findings: readonly FixableFinding[],
  directory: string,
  updates: FileUpdate[],
  hunksByFile: Map<string, UpdateHunk[]>,
): void {
  const formatted = formatUpdates(
    directory,
    updates.map((update: FileUpdate) => ({ ...update, hunks: hunksByFile.get(update.file) ?? [] })),
  );
  const unformatted = new Set<string>();
  for (const update of updates) {
    const text = formatted.texts.get(update.file);
    if (text === undefined) continue;
    if (introducedSyntaxError(update.file, update.before, text)) {
      unformatted.add(update.file);
      continue;
    }
    update.after = update.after.startsWith(byteOrderMark) ? byteOrderMark + withoutByteOrderMark(text) : text;
    const hunks = hunksByFile.get(update.file) ?? [];
    const resized: UpdateHunk[] = [];
    for (const hunk of hunks) {
      const formattedHunk = formatted.hunks.get(hunk.key);
      // A formatter can merge or expand adjacent hunks. Only resize hunks with the same original bounds.
      if (
        !formattedHunk?.after ||
        formattedHunk.line !== hunk.row + 1 ||
        formattedHunk.before.split('\n').length !== hunk.removed
      )
        break;
      resized.push({ ...hunk, added: formattedHunk.after.split('\n').length });
    }
    hunksByFile.set(update.file, resized.length === hunks.length ? resized : []);
  }
  for (const finding of findings) {
    for (const change of finding.fix.changes) {
      const file = realTarget(path.resolve(directory, change.file));
      if (unformatted.has(file)) continue;
      const hunk = formatted.hunks.get(changeKey(file, matchingChange(change)));
      if (hunk) Object.assign(change, hunk);
    }
  }
}

// The whitespace an earlier pass added in front of every non-blank line of `before` at `row`, such as a
// wrapping `try`, or undefined when the lines differ.
function addedIndent(lines: readonly string[], row: number, before: readonly string[]): string | undefined {
  if (row < 0 || row + before.length > lines.length) return undefined;
  const [first] = before;
  const line = lines[row];
  if (!line.endsWith(first)) return undefined;
  const indent = line.slice(0, line.length - first.length);
  if (!/^[ \t]*$/.test(indent) || (indent && !first.trim())) return undefined;
  const matches = before.every((expected, offset) =>
    expected || !indent ? lines[row + offset] === indent + expected : lines[row + offset].trim() === '',
  );
  return matches ? indent : undefined;
}

function editsOf(update: FileUpdate, hunks: readonly UpdateHunk[]): AppliedFileEdits | undefined {
  if (update.before === undefined) return undefined;
  const before = withoutByteOrderMark(update.before).split(/\r?\n/);
  const after = withoutByteOrderMark(update.after).split(/\r?\n/);
  const ordered = hunks.toSorted((left, right) => left.row - right.row);
  let next = 0;
  let shift = 0;
  // Formatting can extend beyond a captured hunk. Only use the row shifts if the intervening text still lines up.
  function gapMatches(end: number): boolean {
    for (let row = next; row < end; row++) {
      if (before[row] !== after[row + shift]) return false;
    }
    return true;
  }
  for (const hunk of ordered) {
    if (!gapMatches(hunk.row)) return undefined;
    next = hunk.row + hunk.removed;
    shift += hunk.added - hunk.removed;
  }
  if (before.length + shift !== after.length || !gapMatches(before.length)) return undefined;
  return { before, after, hunks: ordered };
}

function relocateChange(change: FixChange, edits: AppliedFileEdits): FixChange | undefined {
  const originalRow = change.line - 1;
  const before = change.before.split(/\r?\n/);
  const end = originalRow + before.length;
  if (addedIndent(edits.before, originalRow, before) !== '') return undefined;

  let shift = 0;
  for (const hunk of edits.hunks) {
    if (hunk.row >= end) break;
    const hunkEnd = hunk.row + hunk.removed;
    if (hunkEnd <= originalRow) {
      shift += hunk.added - hunk.removed;
      continue;
    }
    if (originalRow < hunk.row || end > hunkEnd) return undefined;
    return relocateInsideHunk(change, edits, before, hunk, shift);
  }
  return shift ? { ...change, line: change.line + shift } : change;
}

function relocateInsideHunk(
  change: FixChange,
  edits: AppliedFileEdits,
  before: readonly string[],
  hunk: UpdateHunk,
  shift: number,
): FixChange | undefined {
  for (let row = hunk.row; row + before.length <= hunk.row + hunk.removed; row++) {
    if (row !== change.line - 1 && addedIndent(edits.before, row, before) !== undefined) return undefined;
  }
  const first = hunk.row + shift;
  let match: { row: number; indent: string } | undefined;
  for (let row = first; row + before.length <= first + hunk.added; row++) {
    const indent = addedIndent(edits.after, row, before);
    if (indent === undefined) continue;
    if (match) return undefined;
    match = { row, indent };
  }
  if (!match) return undefined;
  const { row, indent } = match;
  if (!indent) return row + 1 === change.line ? change : { ...change, line: row + 1 };
  // Indenting a template literal would change its value.
  if (change.before.includes('`') || change.after.includes('`')) return undefined;
  const withIndent = (text: string): string =>
    text
      .split(/\r?\n/)
      .map((line) => (line ? indent + line : line))
      .join('\n');
  return {
    ...change,
    line: row + 1,
    before: edits.after.slice(row, row + before.length).join('\n'),
    after: withIndent(change.after),
  };
}

function relocateFindingChanges(
  finding: FixableFinding,
  directory: string,
  priorEdits: ReadonlyMap<string, AppliedFileEdits | undefined>,
): FixableFinding | undefined {
  const relocatedChanges: FixChange[] = [];
  for (const change of finding.fix.changes) {
    const file = realTarget(path.resolve(directory, change.file));
    if (!priorEdits.has(file)) {
      relocatedChanges.push(change);
      continue;
    }
    const edits = priorEdits.get(file);
    if (change.create || !edits) return undefined;
    const moved = relocateChange(matchingChange(change), edits);
    if (!moved) return undefined;
    relocatedChanges.push(moved);
  }
  return { ...finding, fix: { ...finding.fix, changes: relocatedChanges } };
}

function relocateDeferred(
  deferred: readonly RefusedFinding[],
  directory: string,
  virtualFiles: ReadonlyMap<string, string>,
  priorEdits: ReadonlyMap<string, AppliedFileEdits | undefined>,
): { retryable: FixableFinding[]; unresolvable: RefusedFinding[] } {
  const retryable: FixableFinding[] = [];
  const unresolvable: RefusedFinding[] = [];
  for (const item of deferred) {
    const relocated = hasFix(item.finding) ? relocateFindingChanges(item.finding, directory, priorEdits) : undefined;
    if (relocated && stagesAlone(relocated, directory, virtualFiles)) retryable.push(relocated);
    else unresolvable.push(item);
  }
  return { retryable, unresolvable };
}

// A deferred fix that no longer applies to the text earlier passes produced is left for the next run,
// rather than stopping every other fix.
function stagesAlone(finding: FixableFinding, directory: string, virtualFiles: ReadonlyMap<string, string>): boolean {
  try {
    stageFixes([finding], directory, virtualFiles);
    return true;
  } catch (error) {
    if (errorCode(error)) throw error;
    return false;
  }
}

interface SinglePassInput {
  pending: readonly FixableFinding[];
  directory: string;
  format: boolean;
  verifyTypes: boolean;
  virtualFiles: Map<string, string>;
  diskOriginals: Map<string, string | undefined>;
}

function recordStagedUpdates(
  updates: readonly FileUpdate[],
  diskOriginals: Map<string, string | undefined>,
  virtualFiles: Map<string, string>,
): void {
  for (const update of updates) {
    if (!diskOriginals.has(update.file)) diskOriginals.set(update.file, update.before);
    virtualFiles.set(update.file, update.after);
  }
}

// Earlier-file diagnostics have no current file to attribute them to. Check each addition against
// the accepted subset so independent fixes survive and an unsafe combination cannot pass.
function splitEarlierTypeError(
  findings: readonly FixableFinding[],
  { directory, diskOriginals, virtualFiles }: SinglePassInput,
  earlierError: string,
): Split {
  const kept: FixableFinding[] = [];
  const refused: RefusedFinding[] = [];
  for (const finding of findings) {
    const candidate = [...kept, finding];
    let reason: string | undefined;
    try {
      const staged = stageFixes(candidate, directory, virtualFiles);
      reason =
        checkStagedTypes(directory, staged, diskOriginals, virtualFiles) ?? staged.refusals.values().next().value;
    } catch (error) {
      if (errorCode(error)) throw error;
      reason = errorMessage(error);
    }
    if (reason) refused.push({ finding, reason });
    else kept.push(finding);
  }
  // Without an attributed refusal, avoid retrying the same failing batch.
  return refused.length
    ? { kept, refused }
    : { kept: [], refused: findings.map((finding) => ({ finding, reason: earlierError })) };
}

function runSinglePass(input: SinglePassInput): {
  applied: FixableFinding[];
  refused: RefusedFinding[];
  deferred: RefusedFinding[];
  priorEdits: Map<string, AppliedFileEdits | undefined>;
} {
  const { pending, directory, format, verifyTypes, virtualFiles, diskOriginals } = input;
  const conflicts = splitCreateConflicts(pending, directory);
  const overlaps = splitOverlapConflicts(conflicts.kept, directory);
  let remaining = overlaps.kept;
  const refused: RefusedFinding[] = [];

  for (;;) {
    const staged = stageFixes(remaining, directory, virtualFiles);
    const { updates, refusals, hunksByFile } = staged;
    const earlierError =
      verifyTypes && updates.length ? checkStagedTypes(directory, staged, diskOriginals, virtualFiles) : undefined;
    if (refusals.size || earlierError) {
      const split = earlierError
        ? splitEarlierTypeError(remaining, input, earlierError)
        : splitRefused(remaining, directory, refusals);
      refused.push(...split.refused);
      remaining = split.kept;
      continue;
    }
    if (format) showFormattedChanges(remaining, directory, updates, hunksByFile);
    recordStagedUpdates(updates, diskOriginals, virtualFiles);
    const deferred = [...conflicts.refused, ...overlaps.refused];
    const priorEdits = new Map<string, AppliedFileEdits | undefined>();
    if (deferred.length) {
      for (const update of updates) priorEdits.set(update.file, editsOf(update, hunksByFile.get(update.file) ?? []));
    }
    return { applied: remaining, refused, deferred, priorEdits };
  }
}

export function writeFixes(
  findings: readonly FixableFinding[],
  directory: string,
  { format, verifyTypes = true, dryRun = false }: { format: boolean; verifyTypes?: boolean; dryRun?: boolean },
): WrittenFixes {
  const virtualFiles = new Map<string, string>();
  const diskOriginals = new Map<string, string | undefined>();
  const allApplied: FixableFinding[] = [];
  const allRefused: RefusedFinding[] = [];
  let pending: FixableFinding[] = [...findings];

  for (let pass = 1; pass <= MAX_FIX_PASSES && pending.length; pass++) {
    const passResult = runSinglePass({ pending, directory, format, verifyTypes, virtualFiles, diskOriginals });
    allApplied.push(...passResult.applied);
    allRefused.push(...passResult.refused);
    if (!passResult.deferred.length || pass === MAX_FIX_PASSES) {
      allRefused.push(...passResult.deferred);
      break;
    }
    const { retryable, unresolvable } = relocateDeferred(
      passResult.deferred,
      directory,
      virtualFiles,
      passResult.priorEdits,
    );
    allRefused.push(...unresolvable);
    if (!retryable.length) break;
    pending = retryable;
  }

  const finalUpdates: FileUpdate[] = [];
  for (const [file, before] of diskOriginals) {
    const after = virtualFiles.get(file);
    if (after !== undefined && after !== before) finalUpdates.push({ file, before, after });
  }
  if (!dryRun && finalUpdates.length) writeUpdates(finalUpdates);
  return { applied: allApplied, refused: allRefused, changedFiles: finalUpdates.length, updates: finalUpdates };
}
