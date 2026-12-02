import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { watchCheckInputs } from './check-watch-inputs.js';
import { killWatchWorker, stopWatchWorker } from './check-watch-process.js';
import { packagePath } from './package-root.js';
import { terminalSafe } from './system/terminal-safe.js';

interface WatchInput {
  args: readonly string[];
  directory: string;
  format: 'text' | 'json';
  dependencyFiles: readonly string[];
}

const settleMilliseconds = 150;
const maximumReportChars = 64 * 1024 * 1024;
const stopSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

function watchCheck({ args, directory, format, dependencyFiles }: WatchInput): Promise<number> {
  return new Promise((resolve) => {
    let debounce: NodeJS.Timeout | undefined;
    let worker: ChildProcess | undefined;
    let dirty = false;
    let closing = false;
    let exitCode = 0;
    let stopping: Promise<void> | undefined;

    function finish(): void {
      for (const signal of stopSignals) process.off(signal, close);
      process.off('disconnect', close);
      resolve(exitCode);
    }

    function close(): void {
      if (closing) return;
      closing = true;
      if (debounce) clearTimeout(debounce);
      inputs.close();
      if (!worker) return finish();
      const stoppingWorker = worker;
      stopping = stopWatchWorker(stoppingWorker)
        .then((stopped) => {
          if (!stopped) throw new Error('Watch could not confirm that the checker process tree stopped.');
        })
        .catch((error: unknown) => {
          if (stoppingWorker.exitCode === null && stoppingWorker.signalCode === null) stoppingWorker.kill('SIGKILL');
          exitCode = 2;
          printWatchError(error instanceof Error ? error.message : String(error));
        });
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
          killWatchWorker(child);
        }
      });
      child.on('error', (error: Error) => {
        errorMessage = error.message;
      });
      child.on('close', (code) => {
        worker = undefined;
        if (closing) {
          void (stopping ?? Promise.resolve()).then(finish);
          return;
        }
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

    // A fresh ordinary check preserves each checker's coverage and can reuse cached reports for unchanged inputs.
    const inputs = watchCheckInputs(directory, dependencyFiles, rerun, (error) => {
      exitCode = 2;
      printWatchError(error.message);
      close();
    });
    for (const signal of stopSignals) process.once(signal, close);
    if (process.connected) process.once('disconnect', close);
    scan();
  });
}

export { watchCheck };
