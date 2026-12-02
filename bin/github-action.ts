import fs from 'node:fs';
import path from 'node:path';
import { runCheck } from '../lib/shared/check.js';
import { renderReports } from '../lib/shared/formats/index.js';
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
  if (
    (GITHUB_EVENT_NAME === 'pull_request' || GITHUB_EVENT_NAME === 'pull_request_target') &&
    isRecord(payload.pull_request) &&
    isRecord(payload.pull_request.base)
  )
    return payload.pull_request.base.sha;
}

function changedOnlyBase(directory: string): string | undefined {
  const base = LOADWISE_BASE_SHA || eventBase();
  if (typeof base !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(base) || /^0+$/.test(base)) return;
  try {
    if (mergeBaseSince(base, directory).base) return base;
  } catch {
    // Checkouts with incomplete history still run the check in full.
  }
}

const upload = LOADWISE_UPLOAD_SARIF === 'true';
const annotate = LOADWISE_ANNOTATIONS === 'true';

async function run(): Promise<number> {
  const args: string[] = [];
  const directory = LOADWISE_PATH || '.';
  if (LOADWISE_CHECKERS) args.push('--only', LOADWISE_CHECKERS);
  if (LOADWISE_CHANGED_ONLY === 'true') {
    const base = changedOnlyBase(path.resolve(directory));
    if (base) args.push('--changed-since', base);
    else
      console.warn(
        'Warning: changed-only has no usable base commit; running a full scan. Fetch the base and full history with actions/checkout fetch-depth: 0.',
      );
  }
  if (LOADWISE_FAIL_ON) args.push('--fail-on', LOADWISE_FAIL_ON);
  if (upload || annotate) args.push('--format', upload ? 'sarif' : 'github');
  args.push('--', directory);

  let reportsForUpload: ReportEntries | undefined;
  function actionFormats(_format: string, entries: ReportEntries): string {
    if (upload && entries.some(({ report }) => report)) reportsForUpload = entries;
    return annotate ? renderReports('github', entries) : '';
  }

  const exitCode = await runCheck(args, undefined, actionFormats);
  if (reportsForUpload && exitCode !== 2) {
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
    return 2;
  })
  // The composite action uploads SARIF before applying the checker exit code.
  .then((exitCode) => fs.appendFileSync(requiredEnvironment(GITHUB_OUTPUT, 'GITHUB_OUTPUT'), `exit-code=${exitCode}\n`))
  .catch((error: unknown) => {
    console.error(messageOf(error));
    process.exitCode = 2;
  });
