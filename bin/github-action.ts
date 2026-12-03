import fs from 'node:fs';
import path from 'node:path';
import { runCheck } from '../lib/shared/check.js';
import { loadSettings } from '../lib/shared/config.js';
import { renderReports } from '../lib/shared/formats/index.js';
import { actionSummary, actionText } from '../lib/shared/reporting/action-summary.js';
import { selectPillars } from '../lib/shared/reporting/pillars.js';
import { mergeBaseSince } from '../lib/performance/migrations/enforce.js';
import { isRecord } from '../lib/shared/system/is-record.js';
import { optionArguments } from '../lib/shared/system/shell-argument.js';
import type { ReportEntry } from '../lib/shared/types/report-formats.js';

const {
  GITHUB_OUTPUT,
  GITHUB_EVENT_NAME,
  GITHUB_EVENT_PATH,
  GITHUB_STEP_SUMMARY,
  RUNNER_TEMP,
  LOADWISE_CHECKERS,
  LOADWISE_PATH,
  LOADWISE_CHANGED_ONLY,
  LOADWISE_BASE_SHA,
  LOADWISE_FAIL_ON,
  LOADWISE_UPLOAD_SARIF,
  LOADWISE_ANNOTATIONS,
  LOADWISE_CONFIG,
  LOADWISE_BASELINE,
  LOADWISE_WORKSPACES,
  LOADWISE_SKIP,
  LOADWISE_MIN_IMPACT,
  LOADWISE_IGNORE,
  LOADWISE_INCLUDE_CONTEXTUAL,
  LOADWISE_ONLINE,
} = process.env;

type ReportEntries = readonly ReportEntry[];
const pullRequestEvent = GITHUB_EVENT_NAME === 'pull_request' || GITHUB_EVENT_NAME === 'pull_request_target';

function requiredEnvironment(value: string | undefined, name: string): string {
  if (!value) throw new TypeError(`${name} is not set`);
  return value;
}

function reportError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  // A trusted prefix and escaped line separators keep details on one diagnostic line.
  // Escape opening brackets because the legacy runner protocol also recognizes inline commands.
  const escapedMessage = message
    .replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'))
    .replaceAll('[', '\\u005b');
  console.error(`Loadwise: ${escapedMessage}`);
}

function eventBase(): unknown {
  if (!GITHUB_EVENT_PATH) return;
  let payload: unknown;
  try {
    payload = JSON.parse(fs.readFileSync(GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    return;
  }
  if (!isRecord(payload)) return;
  if (GITHUB_EVENT_NAME === 'push') return payload.before;
  if (GITHUB_EVENT_NAME === 'merge_group' && isRecord(payload.merge_group)) return payload.merge_group.base_sha;
  if (pullRequestEvent && isRecord(payload.pull_request) && isRecord(payload.pull_request.base))
    return payload.pull_request.base.sha;
}

const unavailableBaseWarning =
  'Warning: changed-only has no usable base commit; running a full scan. Fetch the base and full history with actions/checkout fetch-depth: 0.';
const nonFastForwardWarning = "Warning: the push's earlier commit is outside HEAD's history; running a full scan.";

type RequiredBase = 'base-sha override' | 'pull request base commit';

function changedOnlyComparison(directory: string): { base: string } | { warning: string; requiredBase?: RequiredBase } {
  // The comparison is required by the selected event or input even if its commit cannot be read.
  const requiredBase: RequiredBase | undefined = LOADWISE_BASE_SHA
    ? 'base-sha override'
    : pullRequestEvent
      ? 'pull request base commit'
      : undefined;
  const unavailable = { warning: unavailableBaseWarning, requiredBase };
  const base = LOADWISE_BASE_SHA || eventBase();
  if (typeof base !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(base) || /^0+$/.test(base))
    return unavailable;
  try {
    const commonAncestor = mergeBaseSince(base, directory).base;
    // Changed-since compares against the common ancestor, which can omit reintroduced files on a force push.
    if (commonAncestor && GITHUB_EVENT_NAME === 'push' && !LOADWISE_BASE_SHA && commonAncestor !== base.toLowerCase())
      return { warning: nonFastForwardWarning };
    if (commonAncestor) return { base };
  } catch {
    // Checkouts with incomplete history still run the check in full.
  }
  return unavailable;
}

function includesReliability(directory: string): boolean {
  const selection =
    LOADWISE_CHECKERS || LOADWISE_SKIP
      ? { only: LOADWISE_CHECKERS || undefined, skip: LOADWISE_SKIP || undefined }
      : { only: loadSettings({ directory, explicit: configFile(directory) }).checkers?.join(',') };
  return selectPillars(selection).some(({ name }) => name === 'rel');
}

const upload = LOADWISE_UPLOAD_SARIF === 'true';
const annotate = LOADWISE_ANNOTATIONS === 'true';
const incompleteScanCode = 2;

function repeatedInput(flag: string, value = ''): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => optionArguments(flag, line));
}

function configFile(directory: string): string | undefined {
  return LOADWISE_CONFIG ? path.resolve(directory, LOADWISE_CONFIG) : undefined;
}

function policyArgs(directory: string): string[] {
  const args: string[] = [];
  const config = configFile(directory);
  if (config) args.push('--config', config);
  if (LOADWISE_BASELINE) args.push('--baseline', path.resolve(directory, LOADWISE_BASELINE));
  if (LOADWISE_SKIP) args.push(...optionArguments('--skip', LOADWISE_SKIP));
  if (LOADWISE_MIN_IMPACT) args.push(...optionArguments('--min-impact', LOADWISE_MIN_IMPACT));
  if (LOADWISE_INCLUDE_CONTEXTUAL === 'true') args.push('--include-contextual');
  if (LOADWISE_ONLINE === 'true') args.push('--online');
  return [...args, ...repeatedInput('--workspace', LOADWISE_WORKSPACES), ...repeatedInput('--ignore', LOADWISE_IGNORE)];
}

async function writeSummary(filename: string, entries: ReportEntries): Promise<void> {
  try {
    await fs.promises.appendFile(filename, actionSummary(entries) + '\n');
  } catch {
    console.warn('Could not write the Loadwise job summary.');
  }
}

function comparisonArgs(directory: string): { flags: string[]; incomplete: boolean } {
  if (LOADWISE_CHANGED_ONLY !== 'true') return { flags: [], incomplete: false };
  const comparison = changedOnlyComparison(directory);
  if ('base' in comparison) return { flags: ['--changed-since', comparison.base], incomplete: false };
  console.warn(comparison.warning);
  const contractGate = LOADWISE_FAIL_ON === 'contract';
  const incomplete = (contractGate || comparison.requiredBase !== undefined) && includesReliability(directory);
  if (incomplete) {
    console.error(
      contractGate
        ? 'Cannot compare API contracts without a usable base commit. The contract-gated scan is incomplete.'
        : `Cannot compare API contracts without a usable ${comparison.requiredBase}. The changed-only scan is incomplete.`,
    );
  }
  return { flags: [], incomplete };
}

async function run(): Promise<number> {
  const args: string[] = [];
  const directory = path.resolve(LOADWISE_PATH || '.');
  if (LOADWISE_CHECKERS) args.push('--only', LOADWISE_CHECKERS);
  const comparison = comparisonArgs(directory);
  args.push(...comparison.flags);
  if (LOADWISE_FAIL_ON) args.push('--fail-on', LOADWISE_FAIL_ON);
  args.push(...policyArgs(directory));
  if (upload || annotate || GITHUB_STEP_SUMMARY) args.push('--format', upload ? 'sarif' : 'github');
  args.push('--', directory);

  let reportsForUpload: ReportEntries | undefined;
  let reportsForSummary: ReportEntries | undefined;
  function actionFormats(_format: string, entries: ReportEntries): string {
    if (upload && entries.some(({ report }) => report)) reportsForUpload = entries;
    if (GITHUB_STEP_SUMMARY) {
      reportsForSummary = entries.map((entry) =>
        comparison.incomplete && entry.pillar === 'reliability'
          ? { ...entry, coverage: { status: 'incomplete', exitCode: incompleteScanCode } }
          : entry,
      );
    }
    if (annotate) return renderReports('github', entries);
    return upload ? '' : actionText(entries);
  }

  const sourceExitCode = await runCheck(args, undefined, actionFormats);
  const exitCode = comparison.incomplete ? incompleteScanCode : sourceExitCode;
  if (reportsForSummary && GITHUB_STEP_SUMMARY) await writeSummary(GITHUB_STEP_SUMMARY, reportsForSummary);
  if (reportsForUpload && exitCode !== incompleteScanCode) {
    const directory = await fs.promises.mkdtemp(
      path.join(requiredEnvironment(RUNNER_TEMP, 'RUNNER_TEMP'), 'loadwise-report-'),
    );
    const sarifFile = path.join(directory, 'loadwise.sarif');
    if (/[\r\n]/.test(sarifFile)) throw new Error('RUNNER_TEMP must not contain newlines.');
    await fs.promises.writeFile(sarifFile, renderReports('sarif', reportsForUpload));
    await fs.promises.appendFile(requiredEnvironment(GITHUB_OUTPUT, 'GITHUB_OUTPUT'), `sarif-file=${sarifFile}\n`);
  }
  return exitCode;
}

run()
  .catch((error: unknown) => {
    reportError(error);
    return incompleteScanCode;
  })
  // The composite action uploads SARIF before applying the checker exit code.
  .then((exitCode) => fs.appendFileSync(requiredEnvironment(GITHUB_OUTPUT, 'GITHUB_OUTPUT'), `exit-code=${exitCode}\n`))
  .catch((error: unknown) => {
    reportError(error);
    process.exitCode = incompleteScanCode;
  });
