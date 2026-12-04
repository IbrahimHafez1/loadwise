// Windows only: stops what a killed process left running.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const cleanupTimeoutMs = 10_000;

/**
 * Node has already killed the process `leaderPid`, so `taskkill /t` can no longer walk its tree. Windows
 * keeps each child's parent id, so find the descendants that way and stop them. Only processes created
 * after `startedAt` count, which keeps a reused process id from matching an unrelated process.
 */
function killOrphanedDescendants(leaderPid: number, startedAt: Date): void {
  const script = [
    `$all = @(Get-CimInstance Win32_Process | Where-Object { $_.CreationDate -ge [datetime]'${startedAt.toISOString()}' })`,
    `$queue = @(${leaderPid}); $found = @()`,
    'while ($queue.Count -gt 0) {',
    '  $parent = $queue[0]; $queue = @($queue | Select-Object -Skip 1)',
    '  foreach ($child in ($all | Where-Object { $_.ParentProcessId -eq $parent })) { $found += $child.ProcessId; $queue += $child.ProcessId }',
    '}',
    'foreach ($id in $found) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }',
  ].join('\n');
  const powershell = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: cleanupTimeoutMs,
  });
}

export { killOrphanedDescendants };
