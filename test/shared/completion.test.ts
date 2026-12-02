import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { packagePath } from '../../lib/shared/package-root.js';
import { tempDirectory } from './temp-project.js';

const bin = packagePath('dist/bin/loadwise.js');

function generate(shell: string, directory: string) {
  return spawnSync(process.execPath, [bin, 'completion', shell], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, LOADWISE_AGENT: '1' },
    windowsHide: true,
  });
}

test('shell completion emits scripts for supported shells and rejects unknown shell names', (context) => {
  const directory = tempDirectory(context, 'loadwise-shell-output-');
  for (const [shell, registration] of [
    ['bash', /complete -.*loadwise/],
    ['powershell', /Register-ArgumentCompleter/],
  ] as const) {
    const output = generate(shell, directory);
    assert.equal(output.status, 0, output.stderr);
    assert.equal(output.stderr, '');
    assert.match(output.stdout, registration);
    assert.match(output.stdout, /--changed-since/);
    assert.match(output.stdout, /reliability/);
  }
  assert.deepEqual(fs.readdirSync(directory), []);
  const invalid = generate('unknown', directory);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /completion.*bash.*powershell/i);
});

test('Bash completion offers commands, scope options, checker names, and project paths', (context) => {
  const gitForWindows = 'C:/Program Files/Git/bin/bash.exe';
  const bash = process.platform === 'win32' && fs.existsSync(gitForWindows) ? gitForWindows : 'bash';
  if (spawnSync(bash, ['--version'], { windowsHide: true }).status !== 0) return context.skip('Bash is unavailable');

  const directory = tempDirectory(context, 'loadwise-shell-bash-');
  const completion = generate('bash', directory);
  assert.equal(completion.status, 0, completion.stderr);
  const script = path.join(directory, 'completion.bash');
  fs.writeFileSync(script, completion.stdout);
  fs.mkdirSync(path.join(directory, 'project setup'));
  fs.writeFileSync(path.join(directory, 'custom-config.json'), '{}');
  fs.writeFileSync(path.join(directory, 'first.ts'), '');
  fs.writeFileSync(path.join(directory, '--baseline-example.ts'), '');
  const probe = [
    'source "$1"',
    'check_completion() {',
    '  COMP_WORDS=(loadwise "$@")',
    '  COMP_CWORD=$(($#))',
    '  _loadwise_complete',
    '  printf \'%s\\n\' "${COMPREPLY[@]}"',
    '}',
    'check_completion fi',
    'check_completion check --cha',
    'check_completion fix --only re',
    'check_completion agent pe',
    'check_completion check --config custom',
    'check_completion check ./pro',
    'check_completion perf -- first.ts --base',
  ].join('\n');
  const result = spawnSync(bash, ['--noprofile', '--norc', '-c', probe, 'test', script.replaceAll('\\', '/')], {
    cwd: directory,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^fix\r?$/m);
  assert.match(result.stdout, /^--changed-since\r?$/m);
  assert.match(result.stdout, /^reliability\r?$/m);
  assert.match(result.stdout, /^pending\r?$/m);
  assert.match(result.stdout, /custom-config\.json/);
  assert.match(result.stdout, /project setup/);
  assert.match(result.stdout, /--baseline-example\.ts/);
  assert.doesNotMatch(result.stdout, /^--baseline\r?$/m);
});

test('PowerShell native completion uses the same command and project scope', (context) => {
  if (spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0'], { windowsHide: true }).status !== 0)
    return context.skip('PowerShell is unavailable');
  const directory = tempDirectory(context, 'loadwise-shell-pwsh-');
  const completion = generate('powershell', directory);
  assert.equal(completion.status, 0, completion.stderr);
  fs.writeFileSync(path.join(directory, 'completion.ps1'), completion.stdout);
  fs.mkdirSync(path.join(directory, 'project setup'));
  fs.writeFileSync(path.join(directory, 'custom-config.json'), '{}');
  fs.writeFileSync(path.join(directory, 'first.ts'), '');
  fs.writeFileSync(path.join(directory, '--baseline-example.ts'), '');
  const probe = path.join(directory, 'probe.ps1');
  fs.writeFileSync(
    probe,
    [
      "$ErrorActionPreference = 'Stop'",
      '. (Join-Path $PSScriptRoot completion.ps1)',
      "foreach ($line in @('loadwise fi', 'loadwise check --cha', 'loadwise fix --only re', 'loadwise agent pe', 'loadwise check --config custom', 'loadwise check ./pro', 'loadwise check --only=re', 'loadwise check --skip=perf,re', 'loadwise perf -- first.ts --base')) {",
      '  $completion = TabExpansion2 $line $line.Length',
      '  foreach ($match in $completion.CompletionMatches) {',
      `    if ($line.Contains('=')) { $line.Remove($completion.ReplacementIndex, $completion.ReplacementLength).Insert($completion.ReplacementIndex, $match.CompletionText) }`,
      '    else { $match.CompletionText }',
      '  }',
      '}',
    ].join('\n'),
  );
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', probe], {
    cwd: directory,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^fix\r?$/m);
  assert.match(result.stdout, /^--changed-since\r?$/m);
  assert.match(result.stdout, /^reliability\r?$/m);
  assert.match(result.stdout, /^pending\r?$/m);
  assert.match(result.stdout, /custom-config\.json/);
  assert.match(result.stdout, /project setup/);
  assert.match(result.stdout, /^loadwise check --only=reliability\r?$/m);
  assert.match(result.stdout, /^loadwise check --skip=perf,reliability\r?$/m);
  assert.match(result.stdout, /--baseline-example\.ts/);
  assert.doesNotMatch(result.stdout, /^--baseline\r?$/m);
});
