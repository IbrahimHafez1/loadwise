// Windows only: stops what a killed process left running.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { gitRootFromExecutable, buildCleanupScript } from './windows-orphans-script.js';

const gitLookupTimeoutMs = 10_000;
const cleanupTimeoutMs = 20_000;
/** The Git installation that `git` resolves to on PATH, or undefined when it cannot be determined. */
function findGitRoot(): string | undefined {
  const whereExecutable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe');
  const lookup = spawnSync(whereExecutable, ['git.exe'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
    timeout: gitLookupTimeoutMs,
  });
  const firstMatch = lookup.stdout?.split(/\r?\n/).find((line) => line.trim() !== '');
  return firstMatch ? gitRootFromExecutable(firstMatch.trim()) : undefined;
}

function killOrphanedDescendants(leaderPid: number, startedAt: Date, endedAt: Date, gitRoot: string) {
  const script = buildCleanupScript(leaderPid, startedAt, endedAt, gitRoot);
  const powershell = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  return spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: cleanupTimeoutMs,
  });
}

export { findGitRoot, killOrphanedDescendants };
