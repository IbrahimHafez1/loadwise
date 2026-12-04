import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  REVIEWERS,
  enabledReviewers,
  evaluateReviewer,
  isEligible,
  nextReviewer,
  parseState,
  renderState,
  rotationOrder,
  runRotation,
} from './ai-review-rotation.mjs';

const workflow = fs.readFileSync(new URL('../workflows/ai-review-rotation.yml', import.meta.url), 'utf8');
const ids = (reviewers) => reviewers.map((reviewer) => reviewer.id);
const START = Date.parse('2026-12-05T10:00:00Z');

const emptyEvidence = () => ({ issueComments: [], reviews: [], checkRuns: [] });
const botComment = (login, body, at) => ({ user: { login }, body, created_at: at, updated_at: at });
const isoAfter = (milliseconds) => new Date(START + milliseconds).toISOString();

test('the reviewer list is ordered and Greptile is disabled', () => {
  assert.deepEqual(ids(REVIEWERS), ['coderabbit', 'qodo', 'cubic', 'sourcery', 'greptile']);
  assert.equal(REVIEWERS.find((reviewer) => reviewer.id === 'greptile').enabled, false);
  assert.deepEqual(ids(enabledReviewers()), ['coderabbit', 'qodo', 'cubic', 'sourcery']);
});

test('the first reviewer rotates with the PR number over the enabled reviewers', () => {
  assert.deepEqual(ids(rotationOrder(1200)), ['coderabbit', 'qodo', 'cubic', 'sourcery']);
  assert.deepEqual(ids(rotationOrder(1201)), ['qodo', 'cubic', 'sourcery', 'coderabbit']);
  assert.deepEqual(ids(rotationOrder(1203)), ['sourcery', 'coderabbit', 'qodo', 'cubic']);
  const withGreptile = REVIEWERS.map((reviewer) => ({ ...reviewer, enabled: true }));
  assert.deepEqual(ids(rotationOrder(1202, withGreptile)), ['cubic', 'sourcery', 'greptile', 'coderabbit', 'qodo']);
  assert.deepEqual(rotationOrder(5, []), []);
});

test('fallback walks the rotation, wraps around and ends after every reviewer was asked', () => {
  const asked = [];
  for (let step = 0; step < 4; step += 1) {
    const next = nextReviewer(
      1202,
      asked.map((id) => ({ id })),
    );
    asked.push(next.id);
  }
  assert.deepEqual(asked, ['cubic', 'sourcery', 'coderabbit', 'qodo']);
  assert.equal(
    nextReviewer(
      1202,
      asked.map((id) => ({ id })),
    ),
    undefined,
  );
});

test('drafts, closed pull requests and bot authors are not eligible', () => {
  const pull = { state: 'open', draft: false, user: { login: 'IbrahimHafez1', type: 'User' } };
  assert.equal(isEligible(pull), true);
  assert.equal(isEligible({ ...pull, draft: true }), false);
  assert.equal(isEligible({ ...pull, state: 'closed' }), false);
  assert.equal(isEligible({ ...pull, user: { login: 'dependabot[bot]', type: 'Bot' } }), false);
  assert.equal(isEligible({ ...pull, user: { login: 'some-app[bot]', type: 'User' } }), false);
});

const reviewer = (id) => REVIEWERS.find((candidate) => candidate.id === id);

test("evaluation recognises each reviewer's success and failure signals", () => {
  const since = START;
  const late = isoAfter(1000);

  assert.equal(evaluateReviewer(reviewer('coderabbit'), emptyEvidence(), since), 'pending');
  assert.equal(
    evaluateReviewer(
      reviewer('coderabbit'),
      {
        ...emptyEvidence(),
        checkRuns: [{ name: 'CodeRabbit', status: 'completed', conclusion: 'success', completed_at: late }],
      },
      since,
    ),
    'success',
  );
  assert.equal(
    evaluateReviewer(
      reviewer('coderabbit'),
      {
        ...emptyEvidence(),
        issueComments: [
          botComment(
            'coderabbitai[bot]',
            '> [!WARNING]\n> Rate limit exceeded. Next review available in 12 minutes.',
            late,
          ),
        ],
      },
      since,
    ),
    'failed',
  );
  assert.equal(
    evaluateReviewer(
      reviewer('coderabbit'),
      {
        ...emptyEvidence(),
        reviews: [{ user: { login: 'coderabbitai[bot]' }, state: 'COMMENTED', submitted_at: late }],
      },
      since,
    ),
    'success',
  );

  assert.equal(
    evaluateReviewer(
      reviewer('qodo'),
      {
        ...emptyEvidence(),
        issueComments: [
          botComment('qodo-code-review[bot]', '<h3>Code Review by Qodo</h3> the rate limit handling is wrong', late),
        ],
      },
      since,
    ),
    'success',
  );
  assert.equal(
    evaluateReviewer(
      reviewer('qodo'),
      {
        ...emptyEvidence(),
        issueComments: [botComment('qodo-code-review[bot]', 'You have reached your usage limit.', late)],
      },
      since,
    ),
    'failed',
  );

  assert.equal(
    evaluateReviewer(
      reviewer('cubic'),
      {
        ...emptyEvidence(),
        issueComments: [
          botComment('cubic-dev-ai[bot]', 'cubic cannot start the review: the trial review limit was reached.', late),
        ],
      },
      since,
    ),
    'failed',
  );

  const sourceryCheck = (conclusion) => ({
    ...emptyEvidence(),
    checkRuns: [{ name: 'Sourcery review', status: 'completed', conclusion, completed_at: late }],
  });
  assert.equal(evaluateReviewer(reviewer('sourcery'), sourceryCheck('skipped'), since), 'failed');
  assert.equal(evaluateReviewer(reviewer('sourcery'), sourceryCheck('failure'), since), 'success');
  assert.equal(evaluateReviewer(reviewer('sourcery'), sourceryCheck('success'), since), 'success');
});

test('evidence from before the request, or from other authors, is ignored', () => {
  const evidence = {
    ...emptyEvidence(),
    issueComments: [
      botComment('coderabbitai[bot]', 'Rate limit exceeded', isoAfter(-600_000)),
      botComment('someone', 'Rate limit exceeded', isoAfter(1000)),
    ],
    reviews: [{ user: { login: 'coderabbitai[bot]' }, state: 'PENDING', submitted_at: isoAfter(1000) }],
  };
  assert.equal(evaluateReviewer(reviewer('coderabbit'), evidence, START), 'pending');
});

test('the state comment round-trips', () => {
  const state = { startedAt: isoAfter(0), status: 'running', attempts: [{ id: 'qodo', since: isoAfter(0) }] };
  const body = renderState(state);
  assert.match(body, /^<!-- ai-review-rotation:v1 /);
  assert.match(body, /waiting for Qodo/);
  assert.deepEqual(parseState(body), state);
});

// A fake GitHub: `script(reviewerId, minutesSinceRequest)` returns the evidence a reviewer produces.
function simulate({
  prNumber,
  behaviours,
  existing = [],
  manualReview,
  failingTriggers = [],
  pullCreatedAtMs = -60_000,
}) {
  let clock = START;
  const requested = [];
  const labels = new Set();
  const comments = [...existing];
  let nextId = 100;
  const evidenceNow = () => {
    const evidence = emptyEvidence();
    for (const request of requested) {
      const produced = behaviours[request.id]?.(clock - request.at);
      if (!produced) continue;
      const stamp = new Date(clock).toISOString();
      const [kind, value] = produced;
      if (kind === 'comment') evidence.issueComments.push(botComment(reviewer(request.id).botLogins[0], value, stamp));
      if (kind === 'review')
        evidence.reviews.push({
          user: { login: reviewer(request.id).botLogins[0] },
          state: 'COMMENTED',
          submitted_at: stamp,
        });
      if (kind === 'check')
        evidence.checkRuns.push({
          name: value.name,
          status: 'completed',
          conclusion: value.conclusion,
          completed_at: stamp,
        });
    }
    if (manualReview && clock >= START + manualReview.afterMs) {
      evidence.reviews.push({
        user: { login: manualReview.login },
        state: 'COMMENTED',
        submitted_at: new Date(manualReview.submittedAtMs ?? clock).toISOString(),
      });
    }
    evidence.issueComments.push(...comments);
    return evidence;
  };
  const stampTrigger = (reviewerId) => {
    if (failingTriggers.includes(reviewerId)) throw new Error('GitHub is unavailable');
    requested.push({ id: reviewerId, at: clock });
  };
  const client = {
    getPull: async () => ({
      state: 'open',
      draft: false,
      user: { login: 'author', type: 'User' },
      head: { sha: 'abc' },
      created_at: isoAfter(pullCreatedAtMs),
    }),
    listIssueComments: async () => comments,
    listReviews: async () => evidenceNow().reviews,
    listCheckRuns: async () => evidenceNow().checkRuns,
    createComment: async (_number, body) => {
      const comment = { id: (nextId += 1), body, user: { login: 'github-actions[bot]' } };
      comments.push(comment);
      return comment;
    },
    updateComment: async (id, body) => {
      comments.find((comment) => comment.id === id).body = body;
    },
    addLabel: async (_number, label) => {
      labels.add(label);
    },
    removeLabel: async (_number, label) => {
      labels.delete(label);
    },
  };
  const triggerClient = {
    ...client,
    createComment: async (_number, body) => {
      stampTrigger(REVIEWERS.find((candidate) => candidate.trigger.body === body).id);
    },
    addLabel: async (_number, label) => {
      labels.add(label);
      stampTrigger(REVIEWERS.find((candidate) => candidate.trigger.label === label).id);
    },
  };
  // Merge reviewer-produced comments into what listIssueComments returns.
  client.listIssueComments = async () => evidenceNow().issueComments;
  const run = () =>
    runRotation({
      client,
      triggerClient,
      prNumber,
      now: () => clock,
      sleep: async (milliseconds) => {
        clock += milliseconds;
      },
    });
  return { run, requested, labels, comments, minutes: () => (clock - START) / 60_000 };
}

const succeeds = (id) => (minutes) => {
  if (minutes < 3) return undefined;
  return id === 'qodo' ? ['comment', '<h3>Code Review by Qodo</h3>'] : ['review', id];
};
const rateLimited = (id) => () =>
  ({
    coderabbit: ['comment', 'Rate limit exceeded. Next review available in 12 minutes.'],
    qodo: ['comment', 'You have reached your usage limit.'],
    cubic: ['comment', 'cubic cannot start the review: review limit reached.'],
    sourcery: ['check', { name: 'Sourcery review', conclusion: 'skipped' }],
  })[id];
const silent = () => () => undefined;

test('a successful first reviewer ends the rotation after one request', async () => {
  const world = simulate({ prNumber: 1201, behaviours: { qodo: succeeds('qodo') } });
  const state = await world.run();
  assert.equal(state.status, 'reviewed');
  assert.equal(state.reviewedBy, 'qodo');
  assert.deepEqual(
    world.requested.map((request) => request.id),
    ['qodo'],
  );
  assert.equal(world.labels.size, 0);
});

test('failures and a timeout fall through in order until one reviewer succeeds', async () => {
  const world = simulate({
    prNumber: 1201,
    behaviours: {
      qodo: rateLimited('qodo'),
      cubic: silent(),
      sourcery: rateLimited('sourcery'),
      coderabbit: succeeds('coderabbit'),
    },
  });
  const state = await world.run();
  assert.deepEqual(
    world.requested.map((request) => request.id),
    ['qodo', 'cubic', 'sourcery', 'coderabbit'],
  );
  assert.deepEqual(
    state.attempts.map((attempt) => attempt.outcome),
    ['failed', 'timeout', 'failed', 'success'],
  );
  assert.equal(state.reviewedBy, 'coderabbit');
  assert.ok(world.minutes() >= 15 && world.minutes() < 40, `took ${world.minutes()} minutes`);
});

test('when every reviewer fails the rotation ends, asking each reviewer once', async () => {
  const world = simulate({
    prNumber: 1200,
    behaviours: {
      coderabbit: rateLimited('coderabbit'),
      qodo: rateLimited('qodo'),
      cubic: rateLimited('cubic'),
      sourcery: rateLimited('sourcery'),
    },
  });
  const state = await world.run();
  assert.equal(state.status, 'exhausted');
  assert.equal(world.requested.length, 4);
  assert.match(
    world.comments.find((comment) => comment.body.includes('ai-review-rotation')).body,
    /no reviewer completed a review/,
  );
});

test('a manual review by another reviewer ends the rotation without asking a second one', async () => {
  const world = simulate({
    prNumber: 1200,
    behaviours: { coderabbit: silent() },
    manualReview: { login: 'cubic-dev-ai[bot]', afterMs: 5 * 60_000 },
  });
  const state = await world.run();
  assert.deepEqual(
    world.requested.map((request) => request.id),
    ['coderabbit'],
  );
  assert.equal(state.reviewedBy, 'cubic');
  assert.equal(state.attempts[0].outcome, 'superseded');
});

test('a rerun resumes the recorded attempt instead of triggering again', async () => {
  const state = {
    startedAt: isoAfter(0),
    status: 'running',
    attempts: [{ id: 'coderabbit', since: isoAfter(-60_000), triggered: true }],
  };
  const world = simulate({
    prNumber: 1200,
    behaviours: { coderabbit: succeeds('coderabbit') },
    existing: [{ id: 7, body: renderState(state), user: { login: 'github-actions[bot]' } }],
  });
  world.requested.push({ id: 'coderabbit', at: START - 60_000 });
  const result = await world.run();
  assert.equal(result.reviewedBy, 'coderabbit');
  assert.equal(world.requested.length, 1);
});

test('a finished rotation is not run again', async () => {
  const state = {
    startedAt: isoAfter(0),
    status: 'reviewed',
    reviewedBy: 'qodo',
    attempts: [{ id: 'qodo', since: isoAfter(0), outcome: 'success' }],
  };
  const world = simulate({
    prNumber: 1200,
    behaviours: {},
    existing: [{ id: 7, body: renderState(state), user: { login: 'github-actions[bot]' } }],
  });
  const result = await world.run();
  assert.equal(result.status, 'reviewed');
  assert.equal(world.requested.length, 0);
});

test('a review by another reviewer releases the pending reviewer label', async () => {
  const world = simulate({
    prNumber: 1201,
    behaviours: { qodo: silent() },
    manualReview: { login: 'cubic-dev-ai[bot]', afterMs: 5 * 60_000 },
  });
  const state = await world.run();
  assert.equal(state.reviewedBy, 'cubic');
  assert.equal(state.attempts[0].id, 'qodo');
  assert.equal(world.labels.size, 0);
});

test('a review submitted before the rotation began does not end it', async () => {
  const world = simulate({
    prNumber: 1201,
    behaviours: { qodo: succeeds('qodo') },
    pullCreatedAtMs: -60 * 60_000,
    manualReview: { login: 'cubic-dev-ai[bot]', afterMs: 0, submittedAtMs: START - 30 * 60_000 },
  });
  const state = await world.run();
  assert.equal(state.reviewedBy, 'qodo');
  assert.deepEqual(
    world.requested.map((request) => request.id),
    ['qodo'],
  );
});

test('a trigger that fails is skipped and the next reviewer is asked', async () => {
  const world = simulate({
    prNumber: 1201,
    behaviours: { cubic: succeeds('cubic') },
    failingTriggers: ['qodo'],
  });
  const state = await world.run();
  assert.deepEqual(
    state.attempts.map((attempt) => [attempt.id, attempt.outcome]),
    [
      ['qodo', 'untriggered'],
      ['cubic', 'success'],
    ],
  );
  assert.equal(state.reviewedBy, 'cubic');
  assert.ok(world.minutes() < 15, 'a failed trigger must not wait out the timeout');
});

test('a rerun skips an attempt whose trigger never went out', async () => {
  const state = {
    startedAt: isoAfter(0),
    status: 'running',
    attempts: [{ id: 'qodo', since: isoAfter(-60_000) }],
  };
  const world = simulate({
    prNumber: 1201,
    behaviours: { cubic: succeeds('cubic') },
    existing: [{ id: 7, body: renderState(state), user: { login: 'github-actions[bot]' } }],
  });
  const result = await world.run();
  assert.equal(result.attempts[0].outcome, 'untriggered');
  assert.equal(result.reviewedBy, 'cubic');
});

test('the workflow keeps the security-sensitive shape', () => {
  assert.match(workflow, /workflow_run:\s*\n\s*workflows: \[check\]\s*\n\s*types: \[requested\]/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.doesNotMatch(workflow, /synchronize/);
  assert.match(workflow, /workflow_run\.head_repository\.full_name == github\.repository/);
  assert.match(workflow, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.doesNotMatch(workflow, /ref:.*pull_request\.head/);
  assert.match(
    workflow,
    /group: ai-review-rotation-\$\{\{ github\.event\.workflow_run\.pull_requests\[0\]\.number \}\}/,
  );
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40} # v/);
  assert.match(workflow, /workflow_run\.event == 'pull_request'/);
});
