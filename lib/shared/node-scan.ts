import path from 'node:path';
import { spawnChecker } from './reporting/pillars.js';
import { optionArguments } from './system/shell-argument.js';
import { isProjectDirectory } from './workspaces.js';
import type { ScanOptions, ScanReport, ScanResult } from '../../types/scan.js';

function scanArguments({ checkers, config, workspace = [], staged, uncommitted, changedSince }: ScanOptions): string[] {
  return [
    ...(checkers ? optionArguments('--only', checkers.join(',')) : []),
    ...(config === undefined ? [] : optionArguments('--config', config)),
    ...workspace.flatMap((selector) => optionArguments('--workspace', selector)),
    ...(staged ? ['--staged'] : []),
    ...(uncommitted ? ['--uncommitted'] : []),
    ...(changedSince === undefined ? [] : optionArguments('--changed-since', changedSince)),
  ];
}

export async function scan(options: ScanOptions = {}): Promise<ScanResult> {
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    [options.directory, options.config, options.changedSince].some(
      (value) => value !== undefined && typeof value !== 'string',
    ) ||
    [options.staged, options.uncommitted].some((value) => value !== undefined && typeof value !== 'boolean') ||
    [options.checkers, options.workspace].some(
      (values) => values !== undefined && (!Array.isArray(values) || values.some((value) => typeof value !== 'string')),
    )
  )
    return {
      status: 'invalid-input',
      exitCode: 2,
      notes: 'Expected scan options with string paths, lists of names and boolean Git scope flags.',
    };
  const root = path.resolve(options.directory ?? process.cwd());
  if (!(await isProjectDirectory(root)))
    return { status: 'invalid-input', exitCode: 2, notes: 'Expected a project directory.' };
  const args = scanArguments({
    ...options,
    config: options.config === undefined ? undefined : path.resolve(root, options.config),
  });
  const { code, stdout, stderr } = await spawnChecker(['check', '--json', ...args], root);
  const notes = stderr.trim();
  if (!stdout.trim()) {
    // A checker can stop before emitting JSON. Only a failed CLI argument/config check establishes invalid input.
    const { parseCheckArgs } = await import('./check.js');
    try {
      parseCheckArgs(['--json', ...args, root]);
    } catch (error) {
      return { status: 'invalid-input', exitCode: 2, notes: notes || String(error) };
    }
    return { status: 'incomplete', exitCode: 2, report: null, notes };
  }
  let report: ScanReport;
  try {
    report = JSON.parse(stdout);
  } catch {
    return {
      status: 'incomplete',
      exitCode: 2,
      report: null,
      notes: [notes, 'The checker returned unreadable JSON.'].filter(Boolean).join('\n'),
    };
  }
  const exitCode = code === 0 || code === 1 ? code : 2;
  const missing = Object.entries(report).some(
    ([name, result]) => result === null && report._coverage?.[name]?.status !== 'not-applicable',
  );
  return exitCode === 2 || missing
    ? { status: 'incomplete', exitCode, report, notes }
    : { status: 'complete', exitCode, report, notes };
}
