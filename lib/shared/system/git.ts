// One synchronous way to run git. Callers keep their own limits and error wording; this module only
// fixes the shared parts: UTF-8 text, a hidden Windows console and a clear signal when git is missing.
import { spawnSync } from 'node:child_process';
import { errorCode } from './error-code.js';
import { findGitRoot, killOrphanedDescendants } from './windows-orphans.js';

interface GitRunOptions {
  /** Kills git after this long. Undefined keeps Node's default of no timeout. */
  timeoutMs?: number;
  /** Largest stdout or stderr accepted. Undefined keeps Node's default of 1 MiB. */
  maxBuffer?: number;
  /** Text written to git's stdin. */
  input?: string;
  /**
   * Starts git in `directory` instead of passing `-C directory`. A missing directory then fails the
   * spawn itself with ENOENT, which reads as git missing, where `-C` lets git report it.
   */
  useCwd?: boolean;
}

interface GitResult {
  /** Git ran and exited with status 0. */
  ok: boolean;
  /** The exit status, or null when git could not start, timed out or overflowed its buffer. */
  status: number | null;
  stdout: string;
  stderr: string;
  /** Why git did not run to completion: the spawn, timeout or buffer error. */
  error?: Error;
  /** The spawn failed with ENOENT: git is not on PATH (or, with `useCwd`, the directory is missing). */
  notFound: boolean;
}

function runGit(directory: string, args: readonly string[], options: GitRunOptions = {}): GitResult {
  const { timeoutMs, maxBuffer, input, useCwd = false } = options;
  const startedAt = new Date();
  const run = spawnSync('git', useCwd ? args : ['-C', directory, ...args], {
    cwd: useCwd ? directory : undefined,
    encoding: 'utf8',
    input,
    maxBuffer,
    timeout: timeoutMs,
    windowsHide: true,
  });
  // On Windows `git` is often a wrapper that starts the real git; Node's kill reaches only the wrapper.
  // Only that Git installation's own programs are ever stopped; without a known root nothing more is stopped.
  if (process.platform === 'win32' && run.error && run.pid) {
    const endedAt = new Date();
    const gitRoot = findGitRoot();
    if (gitRoot) killOrphanedDescendants(run.pid, startedAt, endedAt, gitRoot);
  }
  return {
    ok: !run.error && run.status === 0,
    status: run.status,
    // A spawn that never started leaves no output streams.
    stdout: run.stdout ?? '',
    stderr: run.stderr ?? '',
    error: run.error,
    notFound: errorCode(run.error) === 'ENOENT',
  };
}

/** Git's stdout, or the error `execFileSync` would have thrown for the same failure. */
function gitOutputOrThrow(directory: string, args: readonly string[], options: GitRunOptions = {}): string {
  const result = runGit(directory, args, options);
  if (result.error) throw result.error;
  if (!result.ok) {
    // Callers tell outcomes apart by these fields, as on an `execFileSync` error (git grep exits 1 for no match).
    const { status, stdout, stderr } = result;
    throw Object.assign(new Error(`Command failed: git ${args.join(' ')}\n${stderr}`), { status, stdout, stderr });
  }
  return result.stdout;
}

export { gitOutputOrThrow, runGit };
export type { GitResult };
