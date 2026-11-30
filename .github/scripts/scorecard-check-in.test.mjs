import assert from 'node:assert/strict';
import test from 'node:test';
import { sendScorecardCheckIn } from './scorecard-check-in.mjs';

const dsn = 'https://example@ingest.invalid/prefix/42';
function event(action, overrides = {}) {
  return {
    action,
    repository: { id: 17, default_branch: 'main' },
    workflow_run: {
      id: 123,
      run_attempt: 1,
      head_repository: { id: 17 },
      head_branch: 'main',
      path: '.github/workflows/scorecard.yml',
      event: 'schedule',
      run_started_at: '2026-11-30T04:31:00Z',
      updated_at: '2026-11-30T04:31:42Z',
      ...overrides,
    },
  };
}

test('correlates real scheduled starts and terminal outcomes per attempt', async () => {
  const requests = [];
  const request = async (url, options) => {
    assert.equal(options.redirect, 'error');
    requests.push(url);
    return new Response(null, { status: 202 });
  };
  await sendScorecardCheckIn(event('in_progress'), dsn, request);
  await sendScorecardCheckIn(event('completed', { conclusion: 'success' }), dsn, request);
  await sendScorecardCheckIn(event('completed', { conclusion: 'success' }), dsn, request);
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
    await sendScorecardCheckIn(event('completed', { run_attempt: 2, conclusion }), dsn, request);
  }
  const [start, success, retry, ...failed] = requests;
  assert.equal(start.pathname, '/prefix/api/42/cron/openssf-scorecard/example/');
  assert.equal(start.username, '');
  assert.equal(start.searchParams.get('status'), 'in_progress');
  assert.equal(start.searchParams.has('duration'), false);
  assert.equal(success.searchParams.get('status'), 'ok');
  assert.equal(success.searchParams.get('environment'), 'production');
  assert.equal(success.searchParams.get('duration'), '42');
  const id = start.searchParams.get('check_in_id');
  assert.match(id, /^[\da-f]{8}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(success.searchParams.get('check_in_id'), id);
  assert.equal(retry.href, success.href);
  for (const failure of failed) {
    assert.equal(failure.searchParams.get('status'), 'error');
    assert.notEqual(failure.searchParams.get('check_in_id'), id);
  }
});

test('excludes push, PR, fork, other workflow and non-default branch events', async () => {
  for (const overrides of [
    { event: 'push' },
    { event: 'pull_request' },
    { head_repository: { id: 99 } },
    { head_branch: 'other' },
    { path: '.github/workflows/other.yml' },
  ]) {
    await sendScorecardCheckIn(event('completed', overrides), undefined, () => assert.fail('unexpected check-in'));
  }
});

test('delivery errors fail the observer without disclosing the DSN or response body', async () => {
  const started = event('in_progress');
  await assert.rejects(
    sendScorecardCheckIn(started, undefined, () => assert.fail()),
    /project HTTPS DSN/,
  );
  await assert.rejects(
    sendScorecardCheckIn(started, dsn, async () => {
      throw new Error(dsn);
    }),
    {
      message: 'Could not deliver the Scorecard check-in to Sentry.',
    },
  );
  await assert.rejects(
    sendScorecardCheckIn(started, dsn, async () => new Response('private body', { status: 429 })),
    {
      message: 'Sentry rejected the Scorecard check-in (HTTP 429).',
    },
  );
});
