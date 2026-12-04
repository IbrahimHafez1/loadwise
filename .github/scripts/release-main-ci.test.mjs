import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMainCi } from './release-main-ci.mjs';

const run = (name, conclusion, extra = {}) => ({
  id: Math.floor(Math.random() * 1e6),
  name,
  status: 'completed',
  conclusion,
  created_at: '2026-12-04T10:00:00Z',
  ...extra,
});

test('all required workflows green is accepted', () => {
  const result = evaluateMainCi([run('check', 'success'), run('codeql', 'success'), run('scorecard', 'success')]);
  assert.deepEqual(result, { ok: true, problems: [] });
});

test('a failed, cancelled, missing or running workflow blocks the release', () => {
  const failed = evaluateMainCi([run('check', 'failure'), run('codeql', 'success'), run('scorecard', 'success')]);
  assert.equal(failed.ok, false);
  assert.match(failed.problems[0], /check: run \d+ concluded failure/);
  const cancelled = evaluateMainCi([run('check', 'cancelled'), run('codeql', 'success'), run('scorecard', 'success')]);
  assert.match(cancelled.problems[0], /concluded cancelled/);
  const missing = evaluateMainCi([run('check', 'success'), run('scorecard', 'success')]);
  assert.deepEqual(missing.problems, ['codeql: no run on main for this commit']);
  const running = evaluateMainCi([
    run('check', null, { status: 'in_progress' }),
    run('codeql', 'success'),
    run('scorecard', 'success'),
  ]);
  assert.match(running.problems[0], /is in_progress/);
});

test('the newest run of a workflow decides, so a green rerun clears an earlier failure', () => {
  const result = evaluateMainCi([
    run('check', 'failure', { created_at: '2026-12-04T10:00:00Z' }),
    run('check', 'success', { created_at: '2026-12-04T11:00:00Z' }),
    run('codeql', 'success'),
    run('scorecard', 'success'),
  ]);
  assert.equal(result.ok, true);
  const regressed = evaluateMainCi([
    run('check', 'success', { created_at: '2026-12-04T10:00:00Z' }),
    run('check', 'failure', { created_at: '2026-12-04T11:00:00Z' }),
    run('codeql', 'success'),
    run('scorecard', 'success'),
  ]);
  assert.equal(regressed.ok, false);
});
