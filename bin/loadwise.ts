#!/usr/bin/env node
import { packageManifest } from '../lib/shared/package-root.js';
import { terminalSafe } from '../lib/shared/system/terminal-safe.js';
const { version } = packageManifest;
import { respawnWithLargerHeap, shouldRespawnWithLargerHeap } from '../lib/shared/system/heap-limit.js';

const crashReportOption = '--report-crashes';

const usage = `Usage: loadwise [command] [options]

Start here
  loadwise check                    Scan the current project
  loadwise check --uncommitted      Scan your local changes
  loadwise fix                      Preview automatic fixes
  loadwise fix --apply              Apply automatic fixes
  loadwise explain <rule-id>        Read about a finding's rule

Command help
  loadwise check --help             Scan scope, filters, and output
  loadwise fix --help               Fix selection and review modes
  loadwise agent --help             Agent setup, reports, and MCP
  loadwise editor setup             Set up editor diagnostics (see editor --help)
  loadwise lsp [--stdio]            Start the editor language server
  loadwise report-fp --help         Report a false positive

Checker help
  loadwise perf --help              Performance, databases, traces, and plans
  loadwise rel --help               Reliability, migrations, and API contracts
  loadwise maint --help             Maintainability and dependency graphs
  loadwise sec --help               Security and dependency advisories
  loadwise a11y --help              Accessibility

Running loadwise without a command runs check.
Use --version (or -v) for the installed version.
Prefix a command with ${crashReportOption} to opt in to crash reporting.
Documentation: ${packageManifest.homepage}`;

const checkUsage = `Usage: loadwise check [directory] [options]

Scan the current directory or a project directory you supply.
The scan leaves source files untouched.

Examples
  loadwise check
  loadwise check --uncommitted
  loadwise check --only perf,rel
  loadwise check --changed-since origin/main --min-impact high

Scope and configuration
  --only <checkers>                 Run the listed checkers
  --skip <checkers>                 Run every other checker
  --workspace <name|path>           Scope the scan to a workspace (repeatable)
  --uncommitted                    Check staged, unstaged and untracked changes since HEAD
  --staged                         Check lines changed in the Git index
  --changed-since <git-ref>         Check lines changed since a Git ref
  --config <file>                   Use a different Loadwise configuration
  --online                         Query OSV with lockfile package names and versions

Reports and thresholds
  --json                           Output JSON grouped by checker, with _coverage for skipped or partial checks
  --format <text|json|sarif|github>  Choose a report format
  --include-contextual             Show contextual findings and their reasons
  --ignore <rule-id>                Hide findings for a rule (repeatable)
  --min-impact <level>              Select low, medium, high, or critical and above
  --fail-on <contract|all>           Override each checker's exit threshold
  --baseline [file]                 Report findings new since the baseline
  --write-baseline [file]           Record the current findings
  --review                         Save the report and print an agent handoff

Use either --only or --skip with comma-separated checker names.
Checkers: perf, rel, maint, sec, a11y. Full names work too.
The default baseline path is loadwise-baseline.json.

Exit codes: 0 passed, 1 findings met the threshold, 2 incomplete scan or invalid input.
Use loadwise fix --help for fix options.`;

// Each command loads only the code it needs, so a quick `--version` or `explain` does not pay for
// the scanners.
async function main(args: readonly string[]): Promise<number> {
  const [command, ...rest] = args;
  if (command === 'perf') return (await import('../lib/performance/cli.js')).main(rest);
  if (command === 'rel') return (await import('../lib/reliability/cli.js')).main(rest);
  if (command === 'maint') return (await import('../lib/maintainability/cli.js')).main(rest);
  if (command === 'sec') return (await import('../lib/security/cli.js')).main(rest);
  if (command === 'a11y') return (await import('../lib/accessibility/cli.js')).main(rest);
  if (command === 'fix') return (await import('../lib/shared/fix.js')).runFix(rest);
  if (command === 'explain') return (await import('../lib/shared/explain.js')).runExplain(rest);
  if (command === 'report-fp') return (await import('../lib/shared/report-fp.js')).runReportFp(rest);
  if (command === 'lsp') return (await import('../lib/editor/language-server.js')).runLanguageServer(rest);
  if (command === 'editor') return (await import('../lib/editor/setup.js')).runEditor(rest);
  if (command === '--version' || command === '-v') {
    if (rest.length) throw new Error('Usage: loadwise --version');
    console.log(version);
    return 0;
  }
  if (command === 'agent') return (await import('../lib/shared/agent/agent-init.js')).runAgentCommand(rest);
  if (command === '--help' || command === '-h') {
    console.log(usage);
    return 0;
  }
  if (command === 'check' && rest.length === 1 && (rest[0] === '--help' || rest[0] === '-h')) {
    console.log(checkUsage);
    return 0;
  }
  return (await import('../lib/shared/check.js')).runCheck(command === 'check' ? rest : args, checkUsage);
}

// perf, rel, maint, sec and a11y run in this process, whose default heap limit is too small for very large
// projects. One re-spawn with a larger limit keeps their output and exit code the same; a limit the
// user set is never replaced.
const inProcessCheckers = new Set(['perf', 'rel', 'maint', 'sec', 'a11y']);
const recognizedCommands = new Set([
  'check',
  'perf',
  'rel',
  'maint',
  'sec',
  'a11y',
  'fix',
  'explain',
  'report-fp',
  'lsp',
  'editor',
  'agent',
  '--version',
  '-v',
  '--help',
  '-h',
]);

function normalizeCommandTag(rawCommand: string | undefined): string {
  return rawCommand && recognizedCommands.has(rawCommand) ? rawCommand : 'check';
}

async function runMain(commandArgs: readonly string[], reportCrashesFlag: boolean): Promise<void> {
  const command = normalizeCommandTag(commandArgs[0]);
  const crashReportingRequested =
    reportCrashesFlag ||
    Boolean(process.env.LOADWISE_SENTRY_DSN) ||
    process.env.LOADWISE_CRASH_REPORTS === '1' ||
    process.env.LOADWISE_CRASH_REPORTS === 'true';

  if (crashReportingRequested) {
    const { installGlobalCrashHandlers, resolveCrashReportTarget } = await import('../lib/shared/system/sentry.js');
    installGlobalCrashHandlers(command, resolveCrashReportTarget({ flagEnabled: reportCrashesFlag }));
  }

  main(commandArgs)
    .then(async (code) => {
      process.exitCode = code;
      (await import('../lib/shared/agent/agent-session.js')).promptReview(commandArgs);
    })
    .catch(async (error: unknown) => {
      console.error(terminalSafe(error instanceof Error ? error.message : String(error)));
      const { isExpectedCliError, reportCrash, resolveCrashReportTarget } =
        await import('../lib/shared/system/sentry.js');
      if (!isExpectedCliError(error)) {
        const target = resolveCrashReportTarget({ flagEnabled: reportCrashesFlag });
        if (target) {
          const sent = await reportCrash(error, command, target);
          if (sent) {
            console.error('Sent a crash report with Loadwise diagnostic metadata.');
          }
        } else {
          console.error(
            'Unexpected Loadwise error. Prefix the command with --report-crashes (or set LOADWISE_CRASH_REPORTS=1) to send a crash report with Loadwise diagnostic metadata.',
          );
        }
      }
      process.exitCode = 2;
    });
}

const args = process.argv.slice(2);
const reportCrashesFlag = args[0] === crashReportOption;
const commandArgs = reportCrashesFlag ? args.slice(1) : args;
if (inProcessCheckers.has(commandArgs[0] ?? '') && shouldRespawnWithLargerHeap()) {
  respawnWithLargerHeap(import.meta.filename, args);
} else {
  void runMain(commandArgs, reportCrashesFlag);
}
