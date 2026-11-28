// `--fix`: shows each available site fix as a diff and applies the ones the user accepts.
import fs from 'node:fs';
import path from 'node:path';
import { askChoice, labelledLines } from '../../shared/fix/fix-terminal.js';
import { applyFix } from './apply-fix.js';
import type { WrittenByFile } from './apply-fix.js';
import { applyFixSafely } from '../../shared/fix/fix-safety.js';
import { diffLines } from './fix-text.js';
import { createWriteTracker, withoutWhyComment } from '../../shared/fix/fix-presentation.js';
import type { Finding, FindingFix, FixChange } from '../../shared/types.js';
import type { ChangeCapture, FileAccessors, FixRunOptions } from '../types/fix-files.js';
import { applyBulkFixes } from '../../shared/fix.js';
import { checkerHistory } from '../../shared/fix/fix-history.js';
import type * as FixHistory from '../../shared/fix/fix-history.js';
import { printTerminalLine } from '../../shared/system/terminal-safe.js';

type WriteTracker = ReturnType<typeof createWriteTracker>;
type CheckerHistory = NonNullable<ReturnType<typeof FixHistory.checkerHistory>>;

// A finding that carries its fix.
type FixableFinding = Finding & { fix: FindingFix };

const byteOrderMark = '\uFEFF';

// Fix changes name project-relative files. A byte order mark is kept out of the matched text and
// written back.
function projectFiles(root: string): FileAccessors {
  const resolvedRoot = path.resolve(root);
  const marked = new Set<string>();
  function resolveSafe(file: string): string {
    if (file.includes('\0')) throw new Error('Invalid file path outside project root: ' + file);
    const absolute = path.resolve(resolvedRoot, file);
    const relative = path.relative(resolvedRoot, absolute);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('Refusing to access file outside project root: ' + file);
    }
    return absolute;
  }
  return {
    readFile(file) {
      const text = fs.readFileSync(resolveSafe(file), 'utf8');
      if (!text.startsWith(byteOrderMark)) return text;
      marked.add(file);
      return text.slice(1);
    },
    writeFile(file, text) {
      fs.writeFileSync(resolveSafe(file), (marked.has(file) ? byteOrderMark : '') + text);
    },
  };
}

function printFix(finding: Finding, fix: FindingFix, index: number, total: number): void {
  printTerminalLine(`\n[${index}/${total}] ${finding.file}:${finding.line}:${finding.column} [${finding.ruleId}]`);
  printTerminalLine('  ' + finding.message);
  for (const change of fix.changes) {
    printTerminalLine(`  ${change.file}:${change.line}`);
    for (const line of diffLines(change.before, change.after)) printTerminalLine(line);
  }
  if (fix.note) for (const line of labelledLines('Note', fix.note)) printTerminalLine(line);
}

const alreadyAppliedSuffix = 'already applied';

// Records each written change for the fix history, and for the write tracker once `commit` confirms
// the write.
function captureFor(tracker: WriteTracker, root: string, history: CheckerHistory | undefined): ChangeCapture {
  const record = history?.begin();
  const written: FixChange[] = [];
  const capture: ChangeCapture = (change: FixChange) => {
    written.push(change);
    record?.(change);
  };
  capture.commit = () => {
    tracker.recordWrites(
      written.map((change) => ({ ...change, file: path.resolve(root, change.file), owner: change })),
    );
  };
  return capture;
}

// `--no-comments`: drops the why-comment from each fix.
function withoutComments(findings: Finding[], comments = true): void {
  if (comments) return;
  for (const finding of findings) if (finding.fix) finding.fix = withoutWhyComment(finding.fix, finding.ruleId);
}

// What applying one fix needs besides the fix itself.
interface ApplyContext {
  readonly root: string;
  readonly files: FileAccessors;
  readonly tracker: WriteTracker;
  readonly capture: ChangeCapture;
  // Changes this run already wrote, so a fix sharing one rewrite reports "already applied".
  readonly written: WrittenByFile;
}

// Applies the finding's fix where earlier fixes of this run have moved its lines.
function applyFinding(finding: Finding, findingFix: FindingFix, context: ApplyContext): { error?: string } {
  const { root, files, tracker, capture, written } = context;
  const fix = tracker.rebase(findingFix, (file) => path.resolve(root, file));
  if (!fix.changes.some((change: FixChange) => change.create))
    return applyFixSafely(applyFix, fix, files, capture, written);
  // An extraction must publish the new module and rewrite its consumers together.
  try {
    const { refused } = applyBulkFixes([{ ...finding, fix }], root, {
      includeReview: true,
    });
    if (refused.length) return { error: refused[0].reason };
    fix.changes.forEach(capture);
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// Why a chosen id could not be applied, or undefined once its fix went in.
function chosenFixError(finding: Finding | undefined, context: ApplyContext): string | undefined {
  if (!finding) return 'unknown id';
  if (!finding.fix) return 'no automatic fix; this finding needs a manual change';
  return applyFinding(finding, finding.fix, context).error;
}

function printChosenOutcome(id: string, error: string | undefined): void {
  if (!error) console.log('  Applied.');
  else if (error.endsWith(alreadyAppliedSuffix)) console.log(`  ${id}: already applied by an earlier fix.`);
  else printTerminalLine(`  ${id}: not applied, ${error}.`);
}

// `--fix --only`: applies exactly the named fixes without asking. An id whose change an earlier id
// in the same run already made counts as done; any other id that cannot be applied is a failure.
function applyChosenFixes(
  findings: Finding[],
  ids: readonly string[],
  root: string,
  { json = false, comments, format }: FixRunOptions = {},
): number {
  const history = checkerHistory(root, root, 'maint');
  const findingsById = new Map<string, Finding>();
  for (const finding of findings) if (finding.id !== undefined) findingsById.set(finding.id, finding);
  const files = projectFiles(root);
  withoutComments(findings, comments);
  const tracker = createWriteTracker();
  const written: WrittenByFile = new Map();
  const applied: string[] = [];
  const alreadyApplied: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  for (const [index, id] of ids.entries()) {
    const finding = findingsById.get(id);
    if (finding?.fix && !json) printFix(finding, finding.fix, index + 1, ids.length);
    const capture = captureFor(tracker, root, history);
    const error = chosenFixError(finding, { root, files, tracker, capture, written });
    if (finding && !error) {
      applied.push(id);
      capture.commit();
      history?.accept(finding);
    } else if (error?.endsWith(alreadyAppliedSuffix)) alreadyApplied.push(id);
    else failed.push({ id, reason: error ?? '' });
    if (!json) printChosenOutcome(id, error);
  }
  if (format !== false && applied.length) tracker.format(root);
  history?.finish(alreadyApplied, failed);
  if (json) console.log(JSON.stringify({ applied, alreadyApplied, failed }, null, 2));
  else {
    console.log(`
Applied ${applied.length} of ${ids.length} chosen fix(es).`);
    if (applied.length) console.log('Review the changes and run your tests; rerun the check to confirm.');
  }
  return failed.length ? 2 : 0;
}

type Confirmation = 'quit' | 'skip' | 'apply' | 'all';

async function confirmFix(): Promise<Confirmation> {
  const choice = await askChoice('  Apply this fix? [y]es / [n]o / [a]ll remaining / [q]uit: ');
  if (choice === 'q') return 'quit';
  if (choice === 'n') return 'skip';
  if (choice === 'a') return 'all';
  return 'apply';
}

// What an interactive run did with its fixes.
interface FixTally {
  applied: number;
  readonly alreadyApplied: string[];
  readonly failed: { id: string; reason: string }[];
}

// Reports one fix's result and counts it; an applied fix is committed to the write tracker and
// history.
function recordOutcome(
  finding: FixableFinding,
  result: { error?: string },
  tally: FixTally,
  settle: { capture: ChangeCapture; history: CheckerHistory | undefined },
): void {
  if (result.error?.endsWith(alreadyAppliedSuffix)) {
    tally.alreadyApplied.push(finding.id ?? '');
    console.log('  Already applied by an earlier fix.');
  } else if (result.error) {
    tally.failed.push({ id: finding.id ?? '', reason: result.error });
    printTerminalLine('  Skipped: ' + result.error + '.');
  } else {
    tally.applied++;
    settle.capture.commit();
    settle.history?.accept(finding);
    console.log('  Applied.');
  }
}

// How many findings fall outside the automatic fixes.
interface UnfixedCounts {
  readonly automatic: number;
  readonly review: number;
  readonly manual: number;
}

function printSummary(tally: FixTally, counts: UnfixedCounts): void {
  const { applied, alreadyApplied, failed } = tally;
  const { automatic, review, manual } = counts;
  console.log(
    `
Applied ${applied} of ${automatic} automatic fix(es)` +
      (alreadyApplied.length ? `, ${alreadyApplied.length} already applied` : '') +
      (failed.length ? `, ${failed.length} could not be applied` : '') +
      (review ? `; ${review} fix(es) require individual review` : '') +
      (manual ? `; ${manual} finding(s) need a manual change.` : '.'),
  );
  if (applied) console.log('Review the changes and run your tests; rerun the check to confirm.');
  if (failed.length) console.log('Run the same scan again to generate fixes against the current files.');
}

// Findings must already carry their site fixes. Several fixes can touch one function; a later fix
// whose lines an earlier one changed is skipped as stale and reappears, rebuilt, on the next run.
async function applyFixes(
  findings: Finding[],
  root: string,
  { all = false, comments, format }: FixRunOptions & { all?: boolean } = {},
): Promise<number> {
  if (!all && !process.stdin.isTTY)
    throw new Error('--fix asks before each change; use --fix --yes without a terminal.');
  const history = checkerHistory(root, root, 'maint');
  const fixable = findings.filter(
    (finding): finding is FixableFinding => Boolean(finding.fix) && (!all || !finding.fix?.requiresReview),
  );
  const files = projectFiles(root);
  withoutComments(findings, comments);
  const tracker = createWriteTracker();
  const written: WrittenByFile = new Map();
  let applyRest = all;
  const tally: FixTally = { applied: 0, alreadyApplied: [], failed: [] };
  for (const [index, finding] of fixable.entries()) {
    printFix(finding, finding.fix, index + 1, fixable.length);
    if (!applyRest || finding.fix.requiresReview) {
      const decision = await confirmFix();
      if (decision === 'quit') break;
      if (decision === 'skip') continue;
      if (decision === 'all') applyRest = true;
    }
    const capture = captureFor(tracker, root, history);
    const result = applyFinding(finding, finding.fix, { root, files, tracker, capture, written });
    recordOutcome(finding, result, tally, { capture, history });
  }
  if (format !== false && tally.applied) tracker.format(root);
  history?.finish(tally.alreadyApplied, tally.failed, findings);
  const review = all ? findings.filter((finding: Finding) => finding.fix?.requiresReview).length : 0;
  const manual = findings.length - fixable.length - review;
  printSummary(tally, { automatic: fixable.length, review, manual });
  return tally.failed.length ? 2 : 0;
}

export { applyFixes, applyChosenFixes };
