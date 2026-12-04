// Windows only: stops what a killed process left running.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const cleanupTimeoutMs = 10_000;
// Each round stops the descendants it found, then looks again for children they started in the meantime.
const maxCleanupRounds = 5;

/**
 * Node has already killed the process `leaderPid`, so `taskkill /t` can no longer walk its tree. Windows
 * keeps each child's parent id, so find the descendants that way and stop them. A parent id can outlive its
 * process and be reused, so a process only counts as a child when it was created after its parent and, for the
 * leader's own children, before the leader's life ended at `endedAt`. Only processes created after `startedAt`
 * are considered at all. Before stopping a process its creation time is checked again, so an id reused since
 * the snapshot is left alone.
 */
function killOrphanedDescendants(leaderPid: number, startedAt: Date, endedAt: Date): void {
  const script = [
    `$leader = ${leaderPid}; $endedAt = [datetime]'${endedAt.toISOString()}'`,
    `$known = @{ $leader = [datetime]'${startedAt.toISOString()}' }`,
    `for ($round = 0; $round -lt ${maxCleanupRounds}; $round++) {`,
    '  $all = @(Get-CimInstance Win32_Process | Where-Object { $_.CreationDate -ge $known[$leader] })',
    '  $found = @()',
    '  do {',
    '    $added = $false',
    '    foreach ($process in $all) {',
    '      $id = [int]$process.ProcessId',
    '      if ($known.ContainsKey($id)) { continue }',
    '      $parentCreated = $known[[int]$process.ParentProcessId]',
    '      if ($null -eq $parentCreated -or $process.CreationDate -lt $parentCreated) { continue }',
    '      if ($process.ParentProcessId -eq $leader -and $process.CreationDate -gt $endedAt) { continue }',
    '      $known[$id] = $process.CreationDate; $found += $process; $added = $true',
    '    }',
    '  } while ($added)',
    '  if ($found.Count -eq 0) { break }',
    '  foreach ($process in $found) {',
    '    $live = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue',
    '    if ($live -and [math]::Abs(($live.StartTime - $process.CreationDate).TotalSeconds) -lt 1) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }',
    '  }',
    '}',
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
