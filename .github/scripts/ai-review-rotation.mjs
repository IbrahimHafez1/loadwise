// Gives each pull request exactly one automatic AI review. The reviewers' own auto reviews are off; this script
// asks one reviewer at a time (the first one rotates with the PR number) and asks the next only when the previous
// one failed, hit a quota or posted nothing in time. See CONTRIBUTING.md, "Automatic AI review".
//
// To add a reviewer, append an entry to REVIEWERS. To switch one off, set `enabled: false`.
import { pathToFileURL } from 'node:url';

export const MARKER_PREFIX = '<!-- ai-review-rotation:v1 ';
const MARKER_SUFFIX = ' -->';
const DEFAULT_TIMEOUT_MINUTES = 15;
const TOTAL_BUDGET_MINUTES = 90;
const POLL_INTERVAL_SECONDS = 30;
// A reviewer's own notices sit at the top of its comment; later text can quote reviewed code.
const NOTICE_HEAD_LENGTH = 800;
// Absorbs clock differences between the runner and GitHub.
const CLOCK_SLACK_MS = 60_000;
const GITHUB_ACTIONS_LOGIN = 'github-actions[bot]';

/**
 * Fields: `trigger` is a label (the reviewer's own auto review is gated on it) or a comment.
 * `reviewCountsAsSuccess`: a submitted PR review by one of `botLogins` is a completed review.
 * `successComment` / `failureComment`: matched against bot issue comments (failure only against the first 800
 * characters). `checkRun`: a check run whose name matches; a conclusion in `failure` means the review did not happen.
 */
export const REVIEWERS = [
  {
    id: 'coderabbit',
    name: 'CodeRabbit',
    enabled: true,
    trigger: { kind: 'label', label: 'ai-review:coderabbit' },
    timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
    botLogins: ['coderabbitai[bot]'],
    reviewCountsAsSuccess: true,
    failureComment: /rate limit exceeded|review limit reached|next (included )?review available/i,
    checkRun: {
      name: /^CodeRabbit$/,
      success: ['success'],
      failure: ['failure', 'cancelled', 'timed_out', 'action_required'],
    },
  },
  {
    id: 'qodo',
    name: 'Qodo',
    enabled: true,
    trigger: { kind: 'label', label: 'ai-review:qodo' },
    timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
    botLogins: ['qodo-code-review[bot]'],
    reviewCountsAsSuccess: false,
    successComment: /Code Review by Qodo/,
    failureComment:
      /(usage|rate|quota|credit)s?\W.{0,40}limit|limit.{0,40}(reached|exceeded)|out of (credits|quota)|failed to (generate|run|complete)/i,
  },
  {
    id: 'cubic',
    name: 'cubic',
    enabled: true,
    trigger: { kind: 'comment', body: '@cubic-dev-ai review this PR' },
    timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
    botLogins: ['cubic-dev-ai[bot]'],
    reviewCountsAsSuccess: true,
    failureComment:
      /(reached|exceeded).{0,60}(review|trial|monthly).{0,20}limit|trial.{0,40}limit|can'?t start the review|cannot (start|run) the review/i,
    checkRun: { name: /cubic/i, success: ['success'], failure: ['failure', 'cancelled', 'timed_out'] },
  },
  {
    id: 'sourcery',
    name: 'Sourcery',
    enabled: true,
    trigger: { kind: 'label', label: 'sourcery-review' },
    timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
    botLogins: ['sourcery-ai[bot]'],
    reviewCountsAsSuccess: true,
    // Sourcery's "Sourcery review" check is skipped when a rate limit or the re-review cap applies, and fails only
    // when it found blocking issues, which still means it reviewed.
    checkRun: {
      name: /^Sourcery review$/,
      success: ['success', 'failure'],
      failure: ['skipped', 'cancelled', 'timed_out'],
    },
  },
  {
    id: 'greptile',
    name: 'Greptile',
    // Greptile reviews only repositories with 50 or more stars. Set to true after enrolling.
    enabled: false,
    trigger: { kind: 'comment', body: '@greptileai' },
    timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
    botLogins: ['greptile-apps[bot]'],
    reviewCountsAsSuccess: true,
    failureComment: /(reached|exceeded).{0,60}(review|plan|monthly).{0,20}limit|review failed/i,
    checkRun: { name: /greptile/i, success: ['success', 'failure'], failure: ['cancelled', 'timed_out'] },
  },
];

export function enabledReviewers(reviewers = REVIEWERS) {
  return reviewers.filter((reviewer) => reviewer.enabled);
}

/** Enabled reviewers in the order to ask them: the list rotated so PR number mod N comes first. */
export function rotationOrder(prNumber, reviewers = REVIEWERS) {
  const enabled = enabledReviewers(reviewers);
  if (enabled.length === 0) return [];
  const start = prNumber % enabled.length;
  return [...enabled.slice(start), ...enabled.slice(0, start)];
}

/** The first reviewer in rotation order that has not been asked yet, or undefined once all were. */
export function nextReviewer(prNumber, attempts, reviewers = REVIEWERS) {
  const asked = new Set(attempts.map((attempt) => attempt.id));
  return rotationOrder(prNumber, reviewers).find((reviewer) => !asked.has(reviewer.id));
}

/** Drafts and bot-authored pull requests get no automatic review. */
export function isEligible(pull) {
  if (pull.draft || pull.state !== 'open') return false;
  const author = pull.user ?? {};
  return author.type !== 'Bot' && !String(author.login).endsWith('[bot]');
}

function laterThan(timestamp, sinceMs) {
  return Boolean(timestamp) && Date.parse(timestamp) >= sinceMs;
}

/**
 * What one reviewer has done since `sinceMs`: 'success', 'failed' or 'pending'.
 * `evidence` is { issueComments, reviews, checkRuns } as returned by the GitHub REST API.
 */
export function evaluateReviewer(reviewer, evidence, sinceMs) {
  const isBot = (login) => reviewer.botLogins.includes(login);

  const reviews = evidence.reviews.filter(
    (review) => isBot(review.user?.login) && review.state !== 'PENDING' && laterThan(review.submitted_at, sinceMs),
  );
  if (reviewer.reviewCountsAsSuccess && reviews.length > 0) return 'success';

  const comments = evidence.issueComments.filter(
    (comment) => isBot(comment.user?.login) && laterThan(comment.updated_at ?? comment.created_at, sinceMs),
  );
  if (reviewer.successComment && comments.some((comment) => reviewer.successComment.test(comment.body ?? ''))) {
    return 'success';
  }
  if (
    reviewer.failureComment &&
    comments.some((comment) => reviewer.failureComment.test((comment.body ?? '').slice(0, NOTICE_HEAD_LENGTH)))
  ) {
    return 'failed';
  }

  const checks = reviewer.checkRun
    ? evidence.checkRuns.filter(
        (check) =>
          reviewer.checkRun.name.test(check.name) &&
          check.status === 'completed' &&
          laterThan(check.completed_at ?? check.started_at, sinceMs),
      )
    : [];
  if (checks.some((check) => reviewer.checkRun.failure.includes(check.conclusion))) return 'failed';
  if (checks.some((check) => reviewer.checkRun.success.includes(check.conclusion))) return 'success';
  return 'pending';
}

export function parseState(commentBody) {
  const start = commentBody.indexOf(MARKER_PREFIX);
  const end = commentBody.indexOf(MARKER_SUFFIX, start);
  if (start < 0 || end < 0) return undefined;
  return JSON.parse(commentBody.slice(start + MARKER_PREFIX.length, end));
}

function statusLine(state, reviewers) {
  const nameOf = (id) => reviewers.find((reviewer) => reviewer.id === id)?.name ?? id;
  const last = state.attempts.at(-1);
  if (state.status === 'running') return `AI review: waiting for ${nameOf(last.id)}.`;
  if (state.status === 'reviewed') return `AI review: reviewed by ${nameOf(state.reviewedBy)}.`;
  const tried = state.attempts.map((attempt) => nameOf(attempt.id)).join(', ');
  return `AI review: no reviewer completed a review (tried ${tried || 'none'}). Comment a reviewer's command to retry.`;
}

export function renderState(state, reviewers = REVIEWERS) {
  return `${MARKER_PREFIX}${JSON.stringify(state)}${MARKER_SUFFIX}\n${statusLine(state, reviewers)}`;
}

export function createClient({ token, repository, fetchImplementation = fetch }) {
  const base = `https://api.github.com/repos/${repository}`;
  async function request(method, path, body) {
    const response = await fetchImplementation(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      const error = new Error(`${method} ${path} failed with ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? undefined : response.json();
  }
  async function paginate(path, pick = (page) => page) {
    const items = [];
    for (let page = 1; ; page += 1) {
      const separator = path.includes('?') ? '&' : '?';
      const batch = pick(await request('GET', `${path}${separator}per_page=100&page=${page}`));
      items.push(...batch);
      if (batch.length < 100) return items;
    }
  }
  return {
    getPull: (number) => request('GET', `/pulls/${number}`),
    listIssueComments: (number) => paginate(`/issues/${number}/comments`),
    listReviews: (number) => paginate(`/pulls/${number}/reviews`),
    listCheckRuns: (sha) => paginate(`/commits/${sha}/check-runs`, (page) => page.check_runs),
    createComment: (number, body) => request('POST', `/issues/${number}/comments`, { body }),
    updateComment: (commentId, body) => request('PATCH', `/issues/comments/${commentId}`, { body }),
    addLabel: (number, label) => request('POST', `/issues/${number}/labels`, { labels: [label] }),
    async removeLabel(number, label) {
      try {
        await request('DELETE', `/issues/${number}/labels/${encodeURIComponent(label)}`);
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    },
  };
}

async function trigger(triggerClient, number, reviewer) {
  if (reviewer.trigger.kind === 'comment') {
    await triggerClient.createComment(number, reviewer.trigger.body);
    return;
  }
  // Remove first so a leftover label still produces a fresh "labeled" event.
  await triggerClient.removeLabel(number, reviewer.trigger.label);
  await triggerClient.addLabel(number, reviewer.trigger.label);
}

/**
 * Drives one pull request to a single completed review, or to "all failed".
 * `client` reads and keeps the state comment; `triggerClient` adds labels and comments (the token that triggers
 * reviewers, see CONTRIBUTING.md). `now` and `sleep` are injectable for tests.
 */
export async function runRotation({
  client,
  triggerClient = client,
  prNumber,
  reviewers = REVIEWERS,
  now = () => Date.now(),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  log = () => {},
  pollIntervalSeconds = POLL_INTERVAL_SECONDS,
  totalBudgetMinutes = TOTAL_BUDGET_MINUTES,
}) {
  const enabled = enabledReviewers(reviewers);
  const comments = await client.listIssueComments(prNumber);
  const stateComment = comments.find(
    (comment) => comment.user?.login === GITHUB_ACTIONS_LOGIN && comment.body?.includes(MARKER_PREFIX),
  );
  let state = stateComment ? parseState(stateComment.body) : undefined;
  let commentId = stateComment?.id;
  if (state && state.status !== 'running') return state;
  state ??= { startedAt: new Date(now()).toISOString(), status: 'running', attempts: [] };

  async function save() {
    const body = renderState(state, reviewers);
    if (commentId) await client.updateComment(commentId, body);
    else commentId = (await client.createComment(prNumber, body)).id;
  }
  async function finish(status, reviewedBy) {
    state = { ...state, status, ...(reviewedBy ? { reviewedBy } : {}) };
    await save();
    return state;
  }
  async function releaseLabel(reviewer) {
    if (reviewer.trigger.kind === 'label') await triggerClient.removeLabel(prNumber, reviewer.trigger.label);
  }

  const deadline = Date.parse(state.startedAt) + totalBudgetMinutes * 60_000;
  for (;;) {
    const pull = await client.getPull(prNumber);
    const current = state.attempts.find((attempt) => !attempt.outcome);
    const currentReviewer = current && reviewers.find((candidate) => candidate.id === current.id);
    if (!isEligible(pull)) {
      log(`PR ${prNumber} is no longer eligible; stopping.`);
      // A label left behind would start the review on the next unrelated label event.
      if (currentReviewer) await releaseLabel(currentReviewer);
      return state;
    }
    const evidence = {
      issueComments: await client.listIssueComments(prNumber),
      reviews: await client.listReviews(prNumber),
      checkRuns: await client.listCheckRuns(pull.head.sha),
    };
    // Reviews from before this rotation began (a manual review of a draft, say) do not cover the PR as it is now.
    const rotationStartMs = Date.parse(state.startedAt) - CLOCK_SLACK_MS;

    // Never two: a completed review from any reviewer, including a manual request, ends the rotation.
    const finished = enabled.find(
      (reviewer) => reviewer.id !== current?.id && evaluateReviewer(reviewer, evidence, rotationStartMs) === 'success',
    );
    if (finished) {
      if (current) {
        current.outcome = 'superseded';
        await releaseLabel(currentReviewer);
      }
      return finish('reviewed', finished.id);
    }

    if (current && !current.triggered) {
      // The request never went out (the trigger call failed or the job stopped first): move on, do not wait it out.
      current.outcome = 'untriggered';
      log(`${currentReviewer.name} was never asked; moving on.`);
      await releaseLabel(currentReviewer);
      await save();
    } else if (current) {
      const reviewer = currentReviewer;
      const verdict = evaluateReviewer(reviewer, evidence, Date.parse(current.since));
      const timedOut = now() >= Date.parse(current.since) + CLOCK_SLACK_MS + reviewer.timeoutMinutes * 60_000;
      if (verdict === 'success') {
        current.outcome = 'success';
        await releaseLabel(reviewer);
        return finish('reviewed', reviewer.id);
      }
      if (verdict === 'pending' && !timedOut && now() < deadline) {
        await sleep(pollIntervalSeconds * 1000);
        continue;
      }
      current.outcome = verdict === 'failed' ? 'failed' : 'timeout';
      log(`${reviewer.name} ${current.outcome}.`);
      await releaseLabel(reviewer);
      await save();
    }

    const next = nextReviewer(prNumber, state.attempts, reviewers);
    if (!next || now() >= deadline) return finish('exhausted');
    // Record the attempt before triggering, so a rerun never triggers the same reviewer twice.
    const attempt = { id: next.id, since: new Date(now() - CLOCK_SLACK_MS).toISOString() };
    state.attempts.push(attempt);
    await save();
    log(`Asking ${next.name}.`);
    try {
      await trigger(triggerClient, prNumber, next);
    } catch (error) {
      // Left untriggered, the next pass records it and asks the next reviewer.
      log(`Asking ${next.name} failed: ${error.message}`);
      continue;
    }
    attempt.triggered = true;
    await save();
  }
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY;
  const client = createClient({ token: process.env.GITHUB_TOKEN, repository });
  const prNumber = Number(process.env.REVIEW_PR_NUMBER);
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) throw new Error('A valid REVIEW_PR_NUMBER is required.');
  const pull = await client.getPull(prNumber);
  if (pull.head.repo?.full_name !== repository || !isEligible(pull)) return;
  // A personal or app token makes triggers come from a real user, which reviewers that ignore bots require.
  const triggerToken = process.env.AI_REVIEW_TRIGGER_TOKEN || process.env.GITHUB_TOKEN;
  const triggerClient = createClient({ token: triggerToken, repository });
  const state = await runRotation({
    client,
    triggerClient,
    prNumber,
    log: (message) => console.log(message),
  });
  if (state.status === 'exhausted') process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
