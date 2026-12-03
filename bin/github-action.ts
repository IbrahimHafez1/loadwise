import fs from 'node:fs';
import path from 'node:path';
import { runCheck } from '../lib/shared/check.js';
import { loadSettings } from '../lib/shared/config.js';
import { renderReports } from '../lib/shared/formats/index.js';
import { selectPillars } from '../lib/shared/reporting/pillars.js';
import { mergeBaseSince } from '../lib/performance/migrations/enforce.js';
import { isRecord } from '../lib/shared/system/is-record.js';
import type { ReportEntry } from '../lib/shared/types/report-formats.js';

const {
  GITHUB_OUTPUT,
  GITHUB_EVENT_NAME,
  GITHUB_EVENT_PATH,
  RUNNER_TEMP,
  LOADWISE_CHECKERS,
  LOADWISE_PATH,
  LOADWISE_CHANGED_ONLY,
  LOADWISE_BASE_SHA,
  LOADWISE_FAIL_ON,
  LOADWISE_UPLOAD_SARIF,
  LOADWISE_ANNOTATIONS,
} = process.env;

type ReportEntries = readonly ReportEntry[];
const pullRequestEvent = GITHUB_EVENT_NAME === 'pull_request' || GITHUB_EVENT_NAME === 'pull_request_target';

function requiredEnvironment(value: string | undefined, name: string): string {
  if (!value) throw new TypeError(`${name} is not set`);
  return value;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  const only = LOADWISE_CHECKERS || loadSettings({ directory }).checkers?.join(',');
  return selectPillars({ only }).some(({ name }) => name === 'rel');
}

const upload = LOADWISE_UPLOAD_SARIF === 'true';
const annotate = LOADWISE_ANNOTATIONS === 'true';
const incompleteScanCode = 2;

async function run(): Promise<number> {
  const args: string[] = [];
  const directory = LOADWISE_PATH || '.';
  if (LOADWISE_CHECKERS) args.push('--only', LOADWISE_CHECKERS);
  let incompleteContractComparison = false;
  if (LOADWISE_CHANGED_ONLY === 'true') {
    const absoluteDirectory = path.resolve(directory);
    const comparison = changedOnlyComparison(absoluteDirectory);
    if ('base' in comparison) args.push('--changed-since', comparison.base);
    else {
      console.warn(comparison.warning);
      const contractGate = LOADWISE_FAIL_ON === 'contract';
      incompleteContractComparison =
        (contractGate || comparison.requiredBase !== undefined) && includesReliability(absoluteDirectory);
      if (incompleteContractComparison) {
        console.error(
          contractGate
            ? 'Cannot compare API contracts without a usable base commit. The contract-gated scan is incomplete.'
            : `Cannot compare API contracts without a usable ${comparison.requiredBase}. The changed-only scan is incomplete.`,
        );
      }
    }
  }
  if (LOADWISE_FAIL_ON) args.push('--fail-on', LOADWISE_FAIL_ON);
  if (upload || annotate) args.push('--format', upload ? 'sarif' : 'github');
  args.push('--', directory);

  let reportsForUpload: ReportEntries | undefined;
  function actionFormats(_format: string, entries: ReportEntries): string {
    if (upload && entries.some(({ report }) => report)) reportsForUpload = entries;
    return annotate ? renderReports('github', entries) : '';
  }

  const sourceExitCode = await runCheck(args, undefined, actionFormats);
  const exitCode = incompleteContractComparison ? incompleteScanCode : sourceExitCode;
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
    console.error(messageOf(error));
    return incompleteScanCode;
  })
  // The composite action uploads SARIF before applying the checker exit code.
  .then((exitCode) => fs.appendFileSync(requiredEnvironment(GITHUB_OUTPUT, 'GITHUB_OUTPUT'), `exit-code=${exitCode}\n`))
  .catch((error: unknown) => {
    console.error(messageOf(error));
    process.exitCode = incompleteScanCode;
  });
