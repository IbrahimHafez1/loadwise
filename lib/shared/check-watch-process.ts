import { spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { errorCode } from './system/error-code.js';

const shutdownMilliseconds = 3000;
const groupPollMilliseconds = 100;

function signalProcessGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, signal);
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error;
    return false;
  }
}

async function groupStopsWithin(pid: number): Promise<boolean> {
  const deadline = performance.now() + shutdownMilliseconds;
  while (signalProcessGroup(pid, 0)) {
    if (performance.now() >= deadline) return false;
    await delay(groupPollMilliseconds);
  }
  return true;
}

async function stopProcessGroup(pid: number): Promise<boolean> {
  if (!signalProcessGroup(pid, 'SIGTERM') || (await groupStopsWithin(pid))) return true;
  // The process group can outlive its leader. Keep the original group ID for escalation.
  return !signalProcessGroup(pid, 'SIGKILL') || groupStopsWithin(pid);
}

function killWindowsTree(worker: ChildProcess, pid: number): boolean {
  const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  const stopped = spawnSync(taskkill, ['/pid', String(pid), '/t', '/f'], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: shutdownMilliseconds,
  });
  if (stopped.status === 0) return true;
  worker.kill();
  return false;
}

async function stopWatchWorker(worker: ChildProcess): Promise<boolean> {
  if (worker.pid === undefined) return true;
  return process.platform === 'win32' ? killWindowsTree(worker, worker.pid) : stopProcessGroup(worker.pid);
}

function killWatchWorker(worker: ChildProcess): void {
  if (worker.pid === undefined || worker.exitCode !== null || worker.signalCode !== null) return;
  if (process.platform === 'win32') {
    killWindowsTree(worker, worker.pid);
    return;
  }
  try {
    if (signalProcessGroup(worker.pid, 'SIGKILL')) return;
  } catch {
    // Retain a direct worker fallback if process-group signaling fails.
  }
  worker.kill('SIGKILL');
}

export { killWatchWorker, stopProcessGroup, stopWatchWorker };
