// Scores loadwise against the hand-labelled corpus in bench/corpus and fails on regressions.
// Usage: node dist/scripts/score-corpus.js [--from <dir>] [--loadwise <dir>] [--corpus <dir>] [--repos
// a,b]
//        [--concurrency n] [--min-precision <0..1>] [--write-scores] [--json] [--scorecard]
// Scans run in parallel, up to 4 at once by default; lower --concurrency when memory is short.
// --scorecard needs no scan: it reads the label files and bench/corpus/scores.json and writes
// scorecard.md.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { packagePath, packageRoot } from '../lib/shared/package-root.js';
import {
  PILLARS,
  registeredRules,
  fixRuleIds,
  classifyStatus,
  buildScorecard,
  formatCoverageSection,
  formatScorecard,
  formatScorecardFile,
} from './scorecard.js';
import type { LabelCounts } from './scorecard.js';

const CORPUS_DIR = packagePath('bench', 'corpus');
const MANIFEST_PATH = path.join(CORPUS_DIR, 'manifest.json');
const LABELS_DIR = path.join(CORPUS_DIR, 'labels');
const SCORES_PATH = path.join(CORPUS_DIR, 'scores.json');
const SCORECARD_PATH = path.join(CORPUS_DIR, 'scorecard.md');
const FLOOR_EXCEPTIONS_PATH = path.join(CORPUS_DIR, 'precision-floor-exceptions.json');
const PRECISION_FLOOR = 0.8;
const MINIMUM_LABELS_FOR_FLOOR = 10;
const RUN_TIMEOUT_MS = 20 * 60 * 1000;
const MAX_OUTPUT_BYTES = 1024 * 1024 * 1024;
const GIT_TIMEOUT_MS = 30 * 1000;
const CORPUS_PATH_MARKER = 'loadwise-corpus/';
const FLAG_NAMES_WITH_VALUE = new Set(['from', 'loadwise', 'corpus', 'repos', 'concurrency', 'min-precision']);
const FLAG_NAMES_BOOLEAN = new Set(['scorecard', 'json', 'write-scores']);
const RULE_COLUMN_WIDTH = 52;
const NUMBER_COLUMN_WIDTH = 6;

/**
 * The command-line flags: a flag without a value is `true`, a flag that takes one holds its text.
 */
interface ScoreOptions {
  [flag: string]: string | boolean | undefined;
  from?: string;
  loadwise?: string;
  corpus?: string;
  repos?: string;
  concurrency?: string;
  'min-precision'?: string;
  scorecard?: boolean;
  json?: boolean;
  'write-scores'?: boolean;
}

/** One hand-labelled finding in bench/corpus/labels. */
interface Label {
  pillar: string;
  ruleId: string;
  file: string;
  line: number;
  verdict: string;
  note: string;
}

/** A finding as the scan prints it; only these fields are scored. */
interface ScoredFinding {
  ruleId: string;
  file: string;
  line: number;
  contextualReason?: string;
}

/** One scanned repo and pillar. */
interface ScanUnit {
  repo: string;
  pillar: string;
  findings: ScoredFinding[];
}

interface RuleStats {
  tp: number;
  fp: number;
  missed: number;
  unlabelled: number;
  findings: number;
  contextual: number;
  precision: number | null;
  recall: number | null;
}

type StatsByRule = Record<string, RuleStats>;

interface LabelResult {
  key: string;
  repo: string;
  label: Label;
  present: boolean;
}

interface ScoreResult {
  rules: StatsByRule;
  labelResults: LabelResult[];
}

/** bench/corpus/scores.json. */
interface StoredScores {
  scanned?: string[];
  rules: StatsByRule;
  labels?: Record<string, boolean>;
}

interface CountDelta {
  rule: string;
  before: number;
  after: number;
  delta: number;
}

interface CorpusRepo {
  name: string;
  commit: string;
}

interface ScanJob {
  name: string;
  repoDir: string;
  pillar: string;
}

function parseArgs(argv: readonly string[]): ScoreOptions {
  const options: ScoreOptions = {};
  for (let index = 0; index < argv.length; index++) {
    const raw = argv[index];
    if (!raw.startsWith('--')) throw new Error(`Unexpected argument: ${raw}`);
    const body = raw.slice(2);
    const eqIndex = body.indexOf('=');
    const name = eqIndex === -1 ? body : body.slice(0, eqIndex);
    if (FLAG_NAMES_WITH_VALUE.has(name)) {
      const value = eqIndex === -1 ? argv[++index] : body.slice(eqIndex + 1);
      if (value === undefined || value === '' || (eqIndex === -1 && value.startsWith('--'))) {
        throw new Error(`Missing value for --${name}`);
      }
      options[name] = value;
    } else if (FLAG_NAMES_BOOLEAN.has(name)) {
      if (eqIndex !== -1) throw new Error(`Option --${name} does not take a value`);
      options[name] = true;
    } else {
      throw new Error(`Unknown option: --${name}`);
    }
  }
  return options;
}

// Findings carry paths relative to the scan's working directory; labels are relative to the repo
// root.
function normalizeFile(file: string, repo: string): string {
  const slashed = file.replaceAll('\\', '/');
  const marker = `${CORPUS_PATH_MARKER}${repo}/`;
  const markerIndex = slashed.indexOf(marker);
  return markerIndex === -1 ? slashed : slashed.slice(markerIndex + marker.length);
}

const locationKey = ({ ruleId, file, line }: Pick<ScoredFinding, 'ruleId' | 'file' | 'line'>): string =>
  `${ruleId}\0${file}\0${line}`;
const ruleKey = (pillar: string, ruleId: string): string => `${pillar}/${ruleId}`;
const labelKey = (repo: string, label: Label): string =>
  `${repo} ${label.pillar}/${label.ruleId} ${label.file}:${label.line}`;

function emptyRuleStats(): RuleStats {
  return { tp: 0, fp: 0, missed: 0, unlabelled: 0, findings: 0, contextual: 0, precision: null, recall: null };
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : Number((numerator / denominator).toFixed(4));
}

// A unit is one scanned repo and pillar: { repo, pillar, findings: [{ ruleId, file, line,
// contextualReason }] }. A "missed" label that is now reported counts as a TP; a "tp" label that
// vanished counts against recall.
function scoreUnits(units: readonly ScanUnit[], labelsByRepo: Record<string, Label[]>): ScoreResult {
  const rules: StatsByRule = {};
  const labelResults: LabelResult[] = [];
  const statsFor = (pillar: string, ruleId: string) => (rules[ruleKey(pillar, ruleId)] ??= emptyRuleStats());

  for (const unit of units) {
    const labels = (labelsByRepo[unit.repo] ?? []).filter((label) => label.pillar === unit.pillar);
    const labelledKeys = new Set(labels.map(locationKey));
    const defaultKeys = new Set<string>();

    for (const finding of unit.findings) {
      const stats = statsFor(unit.pillar, finding.ruleId);
      if (finding.contextualReason) {
        stats.contextual++;
        continue;
      }
      stats.findings++;
      const key = locationKey({ ...finding, file: normalizeFile(finding.file, unit.repo) });
      defaultKeys.add(key);
      if (!labelledKeys.has(key)) stats.unlabelled++;
    }

    for (const label of labels) {
      const present = defaultKeys.has(locationKey(label));
      const stats = statsFor(unit.pillar, label.ruleId);
      if (label.verdict === 'fp') {
        if (present) stats.fp++;
      } else if (present) {
        stats.tp++;
      } else {
        stats.missed++;
      }
      labelResults.push({ key: labelKey(unit.repo, label), repo: unit.repo, label, present });
    }
  }

  for (const stats of Object.values(rules)) {
    stats.precision = ratio(stats.tp, stats.tp + stats.fp);
    stats.recall = ratio(stats.tp, stats.tp + stats.missed);
  }
  return { rules, labelResults };
}

function labelText({ repo, label }: Pick<LabelResult, 'repo' | 'label'>): string {
  return `${repo} ${label.pillar}/${label.ruleId} ${label.file}:${label.line} [${label.verdict}] ${label.note}`;
}

// Many labelled FPs are still reported today, so a label only regresses against its state in the
// baseline.
function findRegressions(
  current: ScoreResult,
  baseline: Pick<StoredScores, 'rules' | 'labels'>,
  { compareMetrics }: { compareMetrics: boolean },
): string[] {
  const regressions: string[] = [];
  for (const result of current.labelResults) {
    const wasPresent = baseline.labels?.[result.key];
    if (wasPresent === undefined) continue;
    if (result.label.verdict !== 'fp' && wasPresent && !result.present) {
      regressions.push(`labelled TP disappeared: ${labelText(result)}`);
    }
    if (result.label.verdict === 'fp' && !wasPresent && result.present) {
      regressions.push(`labelled FP reappeared: ${labelText(result)}`);
    }
  }
  if (!compareMetrics) return regressions;

  for (const [key, before] of Object.entries(baseline.rules)) {
    const after = current.rules[key] ?? emptyRuleStats();
    for (const metric of ['precision', 'recall'] as const) {
      const beforeValue = before[metric];
      if (beforeValue === null || beforeValue === undefined) continue;
      const afterValue = after[metric] ?? 0;
      if (afterValue < beforeValue) regressions.push(`${key} ${metric} dropped ${beforeValue} -> ${afterValue}`);
    }
  }
  return regressions;
}

function labelStates(labelResults: readonly LabelResult[]): Record<string, boolean> {
  return Object.fromEntries(labelResults.map((result) => [result.key, result.present]));
}

function countDeltas(current: Pick<ScoreResult, 'rules'>, baseline: Pick<StoredScores, 'rules'>): CountDelta[] {
  const deltas: CountDelta[] = [];
  const keys = new Set([...Object.keys(current.rules), ...Object.keys(baseline.rules)]);
  for (const key of [...keys].sort()) {
    const before = baseline.rules[key]?.findings ?? 0;
    const after = current.rules[key]?.findings ?? 0;
    if (before !== after) deltas.push({ rule: key, before, after, delta: after - before });
  }
  return deltas;
}

function readJson<Content>(file: string): Content {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readLabels(repoNames: readonly string[]): Record<string, Label[]> {
  const labelsByRepo: Record<string, Label[]> = {};
  for (const repo of repoNames) {
    const file = path.join(LABELS_DIR, `${repo}.json`);
    labelsByRepo[repo] = fs.existsSync(file) ? readJson<Label[]>(file) : [];
  }
  return labelsByRepo;
}

interface ParsedScan {
  findings: ScoredFinding[];
  skippedFiles: number;
  incompleteReason?: string;
}

function parseScan(text: string, pillar: string, status: number | null = 0): ParsedScan | null {
  const scan: Record<string, { findings?: ScoredFinding[]; skippedFiles?: unknown } | undefined> | null = text.trim()
    ? JSON.parse(text)
    : null;
  const coverage: { _coverage?: Record<string, { status?: unknown } | undefined> } | null = scan;
  const section = scan?.[PILLARS[pillar]];
  if (!section?.findings) return null;
  const skipped = section.skippedFiles;
  const skippedFiles = Array.isArray(skipped) ? skipped.length : typeof skipped === 'number' ? skipped : 0;
  const incompleteReason =
    skippedFiles > 0
      ? `incomplete scan (${skippedFiles} skipped file${skippedFiles === 1 ? '' : 's'})`
      : status !== 0 && status !== 1
        ? `incomplete scan (exit status ${status ?? 'signal'})`
        : coverage?._coverage?.[PILLARS[pillar]]?.status === 'incomplete'
          ? 'incomplete scan (coverage marked incomplete)'
          : undefined;
  return { findings: section.findings, skippedFiles, incompleteReason };
}

function readFromDirectory(directory: string, repo: string, pillar: string): ParsedScan | null {
  const file = path.join(directory, `${repo}.${pillar}.json`);
  return fs.existsSync(file) ? parseScan(fs.readFileSync(file, 'utf8'), pillar) : null;
}

function gitHead(repoDir: string): string | null {
  const result = spawnSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
  return result.status === 0 ? result.stdout.trim() : null;
}

const MAX_STDERR_BYTES = 4096;

interface BoundedCapture {
  push(chunk: Buffer | string): void;
  text(): string;
  readonly truncated: boolean;
  readonly bytes: number;
}

const UTF8_CONTINUATION_MASK = 0xc0;
const UTF8_CONTINUATION_BITS = 0x80;

// Length of the longest prefix that does not end in the middle of a multi-byte character.
function utf8SafeLength(buffer: Buffer): number {
  let end = buffer.length;
  while (end > 0 && (buffer[end - 1] & UTF8_CONTINUATION_MASK) === UTF8_CONTINUATION_BITS) end--;
  if (end === 0) return 0;
  const lead = buffer[end - 1];
  const expected = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return buffer.length - (end - 1) >= expected ? buffer.length : end - 1;
}

function createBoundedCapture(maxBytes: number): BoundedCapture {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let truncated = false;
  return {
    push(chunk: Buffer | string) {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      if (truncated) return;
      if (bytes + buffer.length > maxBytes) {
        truncated = true;
        // Keep the raw prefix: a character split across chunks is trimmed once in text().
        chunks.push(buffer.subarray(0, maxBytes - bytes));
        return;
      }
      chunks.push(buffer);
      bytes += buffer.length;
    },
    text() {
      const retained = Buffer.concat(chunks);
      return (truncated ? retained.subarray(0, utf8SafeLength(retained)) : retained).toString('utf8');
    },
    get truncated() {
      return truncated;
    },
    get bytes() {
      return bytes;
    },
  };
}

interface CapturedRun {
  stdout: string;
  status: number | null;
}

function spawnCaptured(
  command: string,
  args: readonly string[],
  cwd: string,
  label: string,
  maxOutputBytes = MAX_OUTPUT_BYTES,
): Promise<CapturedRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout = createBoundedCapture(maxOutputBytes);
    const stderr = createBoundedCapture(MAX_STDERR_BYTES);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${label}: timed out`));
    }, RUN_TIMEOUT_MS);
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (error: Error) => {
      clearTimeout(timer);
      reject(new Error(`${label}: ${error.message}`));
    });
    child.on('close', (code: number | null) => {
      clearTimeout(timer);
      const errText = stderr.text().trim();
      const errSuffix = errText ? `: ${errText}${stderr.truncated ? ' (stderr truncated)' : ''}` : '';
      if (stdout.truncated) {
        reject(new Error(`${label}: stdout exceeded ${maxOutputBytes} bytes (truncated)${errSuffix}`));
        return;
      }
      if (code !== 0 && code !== null) {
        const outText = stdout.text();
        if (!outText.trim()) {
          reject(new Error(`${label}: exited with code ${code}${errSuffix}`));
          return;
        }
      }
      resolve({ stdout: stdout.text(), status: code });
    });
  });
}

async function spawnWithBoundedOutput(
  command: string,
  args: readonly string[],
  cwd: string,
  label: string,
  maxOutputBytes = MAX_OUTPUT_BYTES,
): Promise<string> {
  return (await spawnCaptured(command, args, cwd, label, maxOutputBytes)).stdout;
}

async function runLoadwiseAsync(
  loadwiseDir: string,
  repoDir: string,
  pillar: string,
  maxOutputBytes = MAX_OUTPUT_BYTES,
): Promise<ParsedScan | null> {
  const cliPath = path.join(loadwiseDir, 'dist', 'bin', 'loadwise.js');
  const label = `loadwise ${pillar} on ${repoDir}`;
  const { stdout, status } = await spawnCaptured(
    process.execPath,
    [cliPath, 'check', repoDir, '--only', pillar, '--json', '--include-contextual'],
    loadwiseDir,
    label,
    maxOutputBytes,
  );
  return parseScan(stdout, pillar, status);
}

async function runPool<Result>(tasks: readonly (() => Promise<Result>)[], concurrency: number): Promise<Result[]> {
  const results: Result[] = [];
  let next = 0;
  async function worker(): Promise<void> {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  }
  const count = Math.max(1, Math.min(concurrency, tasks.length));
  await Promise.all(Array.from({ length: count }, worker));
  return results;
}

async function collectUnits(
  options: ScoreOptions,
  repos: readonly CorpusRepo[],
): Promise<{ units: ScanUnit[]; skipped: string[] }> {
  const loadwiseDir = path.resolve(options.loadwise ?? packageRoot);
  const corpusDir = path.resolve(options.corpus ?? path.join(loadwiseDir, '..', 'loadwise-corpus'));
  const concurrency = Math.max(1, Number(options.concurrency) || Math.min(4, os.cpus().length || 2));
  const units: ScanUnit[] = [];
  const skipped: string[] = [];
  const jobs: ScanJob[] = [];
  for (const { name, commit } of repos) {
    const repoDir = path.join(corpusDir, name);
    const head = options.from ? commit : gitHead(repoDir);
    if (head !== commit) {
      skipped.push(`${name}: HEAD ${head ?? 'unavailable'} differs from pin ${commit}`);
      continue;
    }
    for (const pillar of Object.keys(PILLARS)) {
      jobs.push({ name, repoDir, pillar });
    }
  }
  const outputs = await runPool(
    jobs.map(({ name, repoDir, pillar }) => async () => {
      const scan = options.from
        ? readFromDirectory(path.resolve(options.from), name, pillar)
        : await runLoadwiseAsync(loadwiseDir, repoDir, pillar);
      return { name, pillar, scan };
    }),
    options.from ? 1 : concurrency,
  );
  for (const { name, pillar, scan } of outputs) {
    if (!scan) skipped.push(`${name}.${pillar}: no scan output`);
    else if (scan.incompleteReason) skipped.push(`${name}.${pillar}: ${scan.incompleteReason}`);
    else units.push({ repo: name, pillar, findings: scan.findings });
  }
  return { units, skipped };
}

function formatRuleTable(rules: StatsByRule): string {
  const percent = (value: number | null) => (value === null ? '-' : `${(value * 100).toFixed(0)}%`);
  const columns = ['TP', 'FP', 'miss', 'unlab', 'ctx', 'prec', 'rec'];
  const line = (name: string, cells: readonly (string | number)[]) =>
    name.padEnd(RULE_COLUMN_WIDTH) + cells.map((cell) => String(cell).padStart(NUMBER_COLUMN_WIDTH)).join('');
  const rows = Object.keys(rules)
    .sort()
    .map((key) => {
      const stats = rules[key];
      const { tp, fp, missed, unlabelled, contextual, precision, recall } = stats;
      return line(key, [tp, fp, missed, unlabelled, contextual, percent(precision), percent(recall)]);
    });
  return [line('rule', columns), ...rows].join('\n');
}

function readAllLabels(): Label[] {
  return fs
    .readdirSync(LABELS_DIR)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => readJson<Label[]>(path.join(LABELS_DIR, name)));
}

function countLabels(labels: readonly Label[]): Record<string, LabelCounts> {
  const counts: Record<string, LabelCounts> = {};
  for (const { pillar, ruleId, verdict } of labels) {
    const entry = (counts[ruleKey(pillar, ruleId)] ??= { tp: 0, fp: 0, missed: 0 });
    if (verdict === 'tp' || verdict === 'fp' || verdict === 'missed') entry[verdict]++;
  }
  return counts;
}

async function writeScorecard(): Promise<number> {
  const registry = registeredRules();
  const entries = await Promise.all(
    Object.keys(PILLARS).map(async (pillar) => [pillar, await fixRuleIds(pillar)] as const),
  );
  const fixIdsByPillar = Object.fromEntries(entries);
  const stored = readJson<StoredScores>(SCORES_PATH);
  const manifest = readJson<{ repos: CorpusRepo[] }>(MANIFEST_PATH);
  const repoNames = manifest.repos.map((repo) => repo.name);
  const scanned = stored.scanned ?? [];
  const scorecard = buildScorecard(registry, countLabels(readAllLabels()), stored.rules, fixIdsByPillar, scanned);
  fs.writeFileSync(SCORECARD_PATH, formatScorecard(scorecard, { repoNames, scanned }));
  // The project's own Prettier aligns the tables, so a fresh scorecard passes `npm run
  // format:check`.
  formatScorecardFile(SCORECARD_PATH);
  console.log(`Wrote ${path.relative(process.cwd(), SCORECARD_PATH)}`);
  return 0;
}

// Only default-level findings are scored into tp/fp (contextual ones are counted separately), so
// the floor judges exactly the findings users see by default.
function findBelowFloor(rules: StatsByRule, exceptions: readonly { rule: string }[]): string[] {
  const excepted = new Set(exceptions.map((exception) => exception.rule));
  return Object.keys(rules)
    .sort()
    .filter((key) => {
      const { tp, fp, precision } = rules[key];
      return tp + fp >= MINIMUM_LABELS_FOR_FLOOR && (precision ?? 0) < PRECISION_FLOOR && !excepted.has(key);
    });
}

function readFloorExceptions(): { rule: string }[] {
  return fs.existsSync(FLOOR_EXCEPTIONS_PATH) ? readJson<{ rule: string }[]>(FLOOR_EXCEPTIONS_PATH) : [];
}

function parseMinPrecision(raw: string | boolean | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('--min-precision must be a finite number in [0, 1].');
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error('--min-precision must be a finite number in [0, 1].');
  }
  return value;
}

function overallPrecision(rules: StatsByRule): number | null {
  let tp = 0;
  let fp = 0;
  for (const stats of Object.values(rules)) {
    tp += stats.tp;
    fp += stats.fp;
  }
  return ratio(tp, tp + fp);
}

function findBelowMinPrecision(rules: StatsByRule, minPrecision: number): string[] {
  const below = Object.keys(rules)
    .sort()
    .filter((key) => {
      const { precision } = rules[key];
      return precision !== null && precision < minPrecision;
    });
  const overall = overallPrecision(rules);
  if (overall !== null && overall < minPrecision) below.push('overall');
  return below;
}

function precisionGate(rules: StatsByRule, minimum: number | undefined) {
  const belowMinPrecision = minimum === undefined ? [] : findBelowMinPrecision(rules, minimum);
  const insufficientPrecisionEvidence = minimum !== undefined && overallPrecision(rules) === null;
  if (insufficientPrecisionEvidence)
    console.error('Insufficient evidence for --min-precision: no labelled TP or FP samples.');
  return { belowMinPrecision, insufficientPrecisionEvidence };
}

async function main(argv: readonly string[]): Promise<number> {
  let options: ScoreOptions;
  let minPrecision: number | undefined;
  try {
    options = parseArgs(argv);
    minPrecision = parseMinPrecision(options['min-precision']);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  if (options.scorecard) return await writeScorecard();
  const manifest = readJson<{ repos: CorpusRepo[] }>(MANIFEST_PATH);
  const wanted = options.repos ? new Set(options.repos.split(',')) : null;
  const repos = manifest.repos.filter((repo) => !wanted || wanted.has(repo.name));
  const { units, skipped } = await collectUnits(options, repos);
  const current = scoreUnits(units, readLabels(repos.map((repo) => repo.name)));
  const scanned = units.map((unit) => `${unit.repo}.${unit.pillar}`).sort();
  const { belowMinPrecision, insufficientPrecisionEvidence } = precisionGate(current.rules, minPrecision);
  const precisionFailed = insufficientPrecisionEvidence || belowMinPrecision.length > 0;

  if (options['write-scores']) {
    if (!scanned.length || precisionFailed) {
      const reason = !scanned.length ? 'no corpus units were scanned' : 'the requested precision gate did not pass';
      console.error(`Cannot write scores: ${reason}.`);
      return 1;
    }
    fs.writeFileSync(
      SCORES_PATH,
      `${JSON.stringify({ scanned, rules: current.rules, labels: labelStates(current.labelResults) }, null, 2)}\n`,
    );
    console.log(`Wrote ${path.relative(process.cwd(), SCORES_PATH)} (${Object.keys(current.rules).length} rules)`);
    return 0;
  }

  const baseline: StoredScores = fs.existsSync(SCORES_PATH)
    ? readJson<StoredScores>(SCORES_PATH)
    : { scanned: [], rules: {} };
  const compareMetrics = JSON.stringify(scanned) === JSON.stringify(baseline.scanned);
  const regressions = findRegressions(current, baseline, { compareMetrics });
  const deltas = countDeltas(current, baseline);
  const belowFloor = findBelowFloor(current.rules, readFloorExceptions());
  const exitCode = regressions.length > 0 || belowFloor.length > 0 || precisionFailed ? 1 : 0;

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          scanned,
          skipped,
          rules: current.rules,
          deltas,
          regressions,
          belowFloor,
          belowMinPrecision,
          insufficientPrecisionEvidence,
        },
        null,
        2,
      ),
    );
    return exitCode;
  }
  console.log(formatRuleTable(current.rules));
  for (const note of skipped) console.log(`skipped ${note}`);
  if (!compareMetrics)
    console.log('Scanned set differs from the baseline: rule metrics not compared, label checks apply.');
  for (const { rule, before, after } of deltas) console.log(`count delta ${rule}: ${before} -> ${after}`);
  for (const regression of regressions) console.log(`REGRESSION ${regression}`);
  if (belowFloor.length > 0) console.log(`Below precision floor (${PRECISION_FLOOR}):`);
  for (const key of belowFloor) console.log(`  ${key} precision ${current.rules[key].precision}`);
  if (belowMinPrecision.length > 0) console.log(`Below --min-precision (${minPrecision}):`);
  for (const key of belowMinPrecision) {
    const value = key === 'overall' ? overallPrecision(current.rules) : current.rules[key].precision;
    console.log(`  ${key} precision ${value}`);
  }
  return exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename)
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });

export {
  normalizeFile,
  scoreUnits,
  findRegressions,
  countDeltas,
  labelStates,
  classifyStatus,
  buildScorecard,
  formatCoverageSection,
  formatScorecard,
  findBelowFloor,
  parseArgs,
  createBoundedCapture,
  spawnWithBoundedOutput,
  parseMinPrecision,
  parseScan,
  overallPrecision,
  findBelowMinPrecision,
  main,
  PRECISION_FLOOR,
  MINIMUM_LABELS_FOR_FLOOR,
};
