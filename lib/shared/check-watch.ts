import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { packagePath } from './package-root.js';
import { terminalSafe } from './system/terminal-safe.js';

interface WatchInput {
  args: readonly string[];
  directory: string;
  format: 'text' | 'json';
  dependencyFiles: readonly string[];
}

const settleMilliseconds = 150;
const filePollMilliseconds = 250;
const shutdownMilliseconds = 3000;
const ignoredWatchDirectories: ReadonlySet<string> = new Set(['.git', 'node_modules']);
const maximumReportChars = 64 * 1024 * 1024;
const stopSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

function isIgnoredWatchPath(file: string): boolean {
  return file.split(/[\\/]/).some((segment) => ignoredWatchDirectories.has(segment));
}

function signalWorker(worker: ChildProcess, signal: NodeJS.Signals): void {
  if (!worker.pid || worker.exitCode !== null || worker.signalCode !== null) return;
  if (process.platform === 'win32') {
    // Windows cannot signal a process group. Target only the foreground worker and its own checker children.
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const stopped = spawnSync(taskkill, ['/pid', String(worker.pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: shutdownMilliseconds,
    });
    if (stopped.status !== 0) worker.kill();
    return;
  }
  try {
    process.kill(-worker.pid, signal);
  } catch {
    worker.kill(signal);
  }
}

function watchCheck({ args, directory, format, dependencyFiles }: WatchInput): Promise<number> {
  return new Promise((resolve) => {
    const watchers: { close(): void }[] = [];
    let debounce: NodeJS.Timeout | undefined;
    let worker: ChildProcess | undefined;
    let dirty = false;
    let closing = false;
    let exitCode = 0;
    let exitTimer: NodeJS.Timeout | undefined;

    function finish(): void {
      if (exitTimer) clearTimeout(exitTimer);
      for (const signal of stopSignals) process.off(signal, close);
      process.off('disconnect', close);
      resolve(exitCode);
    }

    function close(): void {
      if (closing) return;
      closing = true;
      if (debounce) clearTimeout(debounce);
      for (const watcher of watchers) watcher.close();
      if (!worker) return finish();
      signalWorker(worker, 'SIGTERM');
      if (process.platform !== 'win32')
        exitTimer = setTimeout(() => worker && signalWorker(worker, 'SIGKILL'), shutdownMilliseconds);
    }

    function rerun(): void {
      dirty = true;
      if (closing || worker) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(scan, settleMilliseconds);
    }

    function printWatchError(message: string): void {
      if (format === 'json') console.log(JSON.stringify({ watchError: terminalSafe(message) }));
      else console.error(terminalSafe(message));
    }

    function scan(): void {
      if (closing || worker) return;
      dirty = false;
      let stdout = '';
      let errorMessage: string | undefined;
      const child = spawn(process.execPath, [packagePath('dist/bin/loadwise.js'), 'check', ...args], {
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, LOADWISE_AGENT: '0' },
      });
      worker = child;
      child.stdout.setEncoding('utf8').on('data', (text: string) => {
        if (closing || errorMessage) return;
        if (format === 'text') process.stdout.write(text);
        else if (stdout.length + text.length <= maximumReportChars) stdout += text;
        else {
          errorMessage = 'Watch report exceeded the output limit.';
          signalWorker(child, 'SIGKILL');
        }
      });
      child.on('error', (error: Error) => {
        errorMessage = error.message;
      });
      child.on('close', (code) => {
        worker = undefined;
        if (closing) return finish();
        if (errorMessage) printWatchError(errorMessage);
        else if (format === 'json') {
          try {
            console.log(JSON.stringify(JSON.parse(stdout)));
          } catch {
            printWatchError(`Check exited with status ${code} without a JSON report. See stderr for details.`);
          }
        }
        if (dirty) rerun();
      });
    }

    function changed(_event: string, file: string | null): void {
      if (!file || !isIgnoredWatchPath(file)) rerun();
    }

    // A fresh ordinary check preserves each checker's coverage and can reuse its cached reports for unchanged inputs.
    try {
      const watcher = fs.watch(directory, { recursive: true }, changed);
      watchers.push(watcher);
      watcher.on('error', (error: Error) => {
        exitCode = 2;
        printWatchError(error.message);
        close();
      });
      for (const file of new Set(dependencyFiles)) {
        const relative = path.relative(directory, file);
        if (
          path.isAbsolute(relative) ||
          relative === '..' ||
          relative.startsWith('..' + path.sep) ||
          isIgnoredWatchPath(relative)
        ) {
          fs.watchFile(file, { interval: filePollMilliseconds }, rerun);
          watchers.push({ close: () => fs.unwatchFile(file, rerun) });
        }
      }
    } catch (error) {
      for (const watcher of watchers) watcher.close();
      throw error;
    }
    for (const signal of stopSignals) process.once(signal, close);
    if (process.connected) process.once('disconnect', close);
    scan();
  });
}

export { watchCheck };
