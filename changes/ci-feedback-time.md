---
section: Changed
---

The test runner's `--ci-shard` option accepts several shard numbers, such as `--ci-shard=1,3/4`, to run them in one Node process. The slow-suite weights are refreshed from hosted CI timings, so the CI shards finish closer together.

- The package smoke test and the representative recall cases moved from the first Node 24 test shard to the Node 22.13.0 smoke-test job, so that shard no longer gates pull request feedback on them. Each still runs once per run.
- The two native-engine test shards (and the macOS native halves) are split by suite weight through `run-tests --ci-shard=N/2`, covering the same files as before. Weighted suites are now balanced over the suites a run selects, so an explicit file list is balanced too.
- A failed read of the pull request labels (a rate limit, say) no longer fails the `scope` job; it runs the full matrix as if the `full-ci` label were set and logs a notice.
- The AI review rotation reviews each pushed head commit of a ready pull request once, including pushes after an earlier review, instead of only the first. A newer push cancels the rotation for the older commit, a re-run for an older commit stops before it can cancel the current one, and a duplicate event for a commit already handled posts nothing. A Qodo review counts only for the commit its comment links.
- When every reviewer hit its quota or posted nothing in time, the commit is marked deferred in the PR comment and the job summary, with each reviewer and why, and the job still passes.
- The AI review rotation polls every 60 seconds instead of 30, to stay inside the workflow token's hourly API limit (estimate) when several pull requests wait at once.
- The AI review rotation waits about 75 seconds before asking the first reviewer and stops quietly if a newer push arrived, so two quick pushes use one reviewer request.
- Reviewers that failed or timed out on a pull request's previous commit are asked last for its next commit.
- A rotation for the same commit that began longer ago than the 90-minute budget (a pull request made ready again much later) starts again instead of ending as deferred, and still counts a review completed since the old start.
