import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const monitorSlug = 'openssf-scorecard';

// Each GitHub run attempt has its own pair, even when the notification jobs are retried.
function checkInId(repositoryId, run) {
  const bytes = createHash('sha256').update(`${repositoryId}/${run.id}/${run.run_attempt}`).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex', 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export async function sendScorecardCheckIn(event, dsn, request = fetch) {
  const run = event.workflow_run;
  if (
    run?.event !== 'schedule' ||
    run.path !== '.github/workflows/scorecard.yml' ||
    run.head_branch !== event.repository.default_branch ||
    run.head_repository?.id !== event.repository.id
  )
    return;
  if (!['in_progress', 'completed'].includes(event.action)) return;
  if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    throw new Error('Missing GitHub run or attempt identifier.');
  }
  let target;
  if (URL.canParse(dsn)) {
    const source = new URL(dsn);
    const project = /^(.*)\/(\d+)\/?$/.exec(source.pathname);
    if (source.protocol === 'https:' && /^[a-zA-Z0-9]+$/.test(source.username) && project) {
      target = new URL(`${source.origin}${project[1]}/api/${project[2]}/cron/${monitorSlug}/${source.username}/`);
    }
  }
  if (!target) throw new Error('Set LOADWISE_SENTRY_DSN to the Sentry project HTTPS DSN.');

  const complete = event.action === 'completed';
  if (complete && !run.conclusion) throw new Error('Completed Scorecard run has no conclusion.');
  const status = complete ? (run.conclusion === 'success' ? 'ok' : 'error') : 'in_progress';
  target.searchParams.set('status', status);
  target.searchParams.set('check_in_id', checkInId(event.repository.id, run));
  target.searchParams.set('environment', 'production');
  if (complete) {
    const elapsed = Date.parse(run.updated_at) - Date.parse(run.run_started_at);
    if (elapsed >= 0) target.searchParams.set('duration', String(elapsed / 1000));
  }
  let response;
  try {
    response = await request(target, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new Error('Could not deliver the Scorecard check-in to Sentry.');
  }
  if (!response.ok) throw new Error(`Sentry rejected the Scorecard check-in (HTTP ${response.status}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await sendScorecardCheckIn(
    JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')),
    process.env.LOADWISE_SENTRY_DSN,
  );
}
