export interface Job {
  id: string;
  attempts: number;
  run(): Promise<void>;
}

const MAX_ATTEMPTS = 5;

function backoffDelay(attempts: number): number {
  // clean: unused-local-function
  return Math.min(1000 * 2 ** attempts, 60_000);
}

function legacyBackoff(attempts: number): number {
  // expect: unused-local-function
  return attempts * 1000;
}

function _keepForDebugging(job: Job): string {
  // clean: unused-local-function
  return `${job.id}#${job.attempts}`;
}

export function scheduleRetry(job: Job): number {
  return backoffDelay(job.attempts);
}

export async function runJobs(jobs: Job[]): Promise<string[]> {
  const failed: string[] = [];
  const startedAt = new Date(); // expect: unused-local-variable
  const { id: _ignored, ...rest } = jobs[0] ?? { id: '', attempts: 0 }; // clean: unused-local-variable
  for (const job of jobs) {
    try {
      await job.run();
    } catch (error: any) {
      // expect: explicit-any
      if (job.attempts + 1 >= MAX_ATTEMPTS) failed.push(`${job.id}: ${error.message}`);
    }
  }
  let processed = 0; // clean: unused-local-variable
  processed += jobs.length;
  return [...failed, String(processed), JSON.stringify(rest)];
}
