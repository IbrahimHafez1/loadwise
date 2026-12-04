// The PowerShell that finds and stops what a killed process left running (Windows only), and the Git-root rule it enforces.
import path from 'node:path';

// Each round stops the descendants it found, then looks again for children they started in the meantime.
const maxCleanupRounds = 5;
const inventorySettleMs = 100;
const gitLauncherDirectories = new Set(['cmd', 'bin']);
const gitPlatformDirectories = new Set(['mingw64', 'mingw32', 'clangarm64']);

function normalizeForComparison(filePath: string): string {
  return path.win32.normalize(filePath).replace(/\\+$/, '').toLowerCase();
}

/**
 * Node has already killed the process `leaderPid`, so `taskkill /t` can no longer walk its tree. Windows
 * keeps each child's parent id, so find the descendants that way and stop them. A parent id can outlive its
 * process and be reused, so a process only counts as a child when it was created after its parent and before its
 * parent's life ended: `endedAt` for the leader, the moment a round stopped it for any other process. Only processes created after `startedAt`
 * are considered at all. Before stopping a process its creation time is checked again, so an id reused since
 * the snapshot is left alone.
 *
 * Time windows cannot rule out a reused process id, so a hard rule backs them: only a process whose executable
 * lies inside `gitRoot` (the Git installation that was run) is ever considered or stopped.
 */
function buildCleanupScript(leaderPid: number, startedAt: Date, endedAt: Date, gitRoot: string): string {
  const rootPrefix = `${normalizeForComparison(gitRoot)}\\`;
  return [
    `$root = '${rootPrefix.replaceAll("'", "''")}'`,
    `$leader = ${leaderPid}; $endedAt = [datetime]'${endedAt.toISOString()}'`,
    `$known = @{ $leader = [datetime]'${startedAt.toISOString()}' }; $ended = @{ $leader = $endedAt }`,
    '$quietRound = $false',
    `for ($round = 0; $round -lt ${maxCleanupRounds}; $round++) {`,
    "  $all = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,ExecutablePath | Where-Object { $_.CreationDate -ge $known[$leader] -and $_.ExecutablePath -and $_.ExecutablePath.Replace('/', '\\').ToLowerInvariant().StartsWith($root) })",
    '  $found = @()',
    '  do {',
    '    $added = $false',
    '    foreach ($process in $all) {',
    '      $id = [int]$process.ProcessId',
    '      if ($known.ContainsKey($id)) { continue }',
    '      $parentCreated = $known[[int]$process.ParentProcessId]',
    '      if ($null -eq $parentCreated -or $process.CreationDate -lt $parentCreated) { continue }',
    '      $parentEnded = $ended[[int]$process.ParentProcessId]',
    '      if ($null -ne $parentEnded -and $process.CreationDate -ge $parentEnded) { continue }',
    '      $known[$id] = $process.CreationDate; $found += $process; $added = $true',
    '    }',
    '  } while ($added)',
    // A new process may take another snapshot to appear with an executable path.
    '  if ($found.Count -eq 0) {',
    '    if ($round -eq 0 -or $quietRound) { break }',
    '    $quietRound = $true',
    `    Start-Sleep -Milliseconds ${inventorySettleMs}`,
    '    continue',
    '  }',
    '  $quietRound = $false',
    '  foreach ($process in $found) {',
    '    $live = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue',
    '    if ($live -and [math]::Abs(($live.StartTime - $process.CreationDate).TotalSeconds) -lt 1) {',
    '      try {',
    '        Stop-Process -InputObject $live -Force -ErrorAction Stop',
    '        $live.WaitForExit()',
    '      } catch { }',
    '    }',
    '    $ended[[int]$process.ProcessId] = Get-Date',
    '  }',
    '}',
  ].join('\n');
}

/** `C:\Program Files\Git\cmd\git.exe` (or `bin\`, `mingw64\bin\`) gives `C:\Program Files\Git`; undefined for an unknown layout. */
function gitRootFromExecutable(gitExecutable: string): string | undefined {
  let directory = path.win32.dirname(path.win32.normalize(gitExecutable));
  if (!gitLauncherDirectories.has(path.win32.basename(directory).toLowerCase())) return undefined;
  directory = path.win32.dirname(directory);
  if (gitPlatformDirectories.has(path.win32.basename(directory).toLowerCase()))
    directory = path.win32.dirname(directory);
  return path.win32.parse(directory).root === directory ? undefined : directory;
}

export { buildCleanupScript, gitRootFromExecutable };
