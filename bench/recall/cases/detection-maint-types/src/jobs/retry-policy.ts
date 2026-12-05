import { format, inspect } from 'node:util'; // expect: unused-import
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto'; // clean: unused-import
import type { Job } from './runner.js';

export function retryMessage(format: string, job: Job): string {
  return format.replace('{id}', job.id);
}

export function describeJob(job: Job): string {
  return inspect(job, { depth: 1 }); // clean: unused-import
}

export function describeJobs(jobs: Job[], inspect = false): string[] {
  return jobs.map((job) => (inspect ? `${job.id}:${job.attempts}` : job.id));
}

export function retryToken(): string {
  try {
    return randomUUID();
  } catch (randomUUID) {
    return String(randomUUID);
  }
}

export async function waitBeforeRetry(job: Job): Promise<void> {
  const delay = job.attempts * 100;
  const snapshot = { ...job, delay }; // expect: unused-local-variable
  await sleep(delay);
}

export function retryPayload(job: Job): { id: string; delay: number } {
  const delay = job.attempts * 100; // clean: unused-local-variable
  return { id: job.id, delay };
}

export function retrySummary(job: Job): string {
  const attempts = job.attempts; // expect: unused-local-variable
  return `${job.id} retried ${job.attempts} times`;
}

export function remainingAttempts(job: Job, limit: number): number {
  let remaining = limit - job.attempts; // clean: unused-local-variable
  if (remaining < 0) remaining = 0;
  return remaining;
}

export function attemptLabels(jobs: Job[]): string[] {
  const labels: string[] = []; // clean: unused-local-variable
  for (const job of jobs) labels.push(`${job.id}:${job.attempts}`);
  return labels;
}

export function pendingIds(jobs: Job[]): Set<string> {
  const seen = new Set<string>(); // clean: unused-local-variable
  for (const job of jobs) seen.add(job.id);
  return new Set(jobs.map((job) => job.id));
}

export function attemptCounter(): () => number {
  let calls = 0; // clean: unused-local-variable
  return () => calls++;
}
