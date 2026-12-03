import { AsyncLocalStorage } from 'node:async_hooks';

const reviewFixMode = new AsyncLocalStorage<boolean>();

function withReviewFixes<Result>(enabled: boolean, run: () => Result): Result {
  return reviewFixMode.run(enabled, run);
}

function reviewFixesRequested(): boolean {
  return reviewFixMode.getStore() === true;
}

export { reviewFixesRequested, withReviewFixes };
