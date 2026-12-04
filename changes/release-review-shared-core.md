---
section: Fixed
---

- `--staged`, `--changed-since` and `--uncommitted` no longer count unchanged lines between two nearby edits as changed when git config sets `diff.interHunkContext`.
- SARIF and GitHub annotations leave out the location of a finding without a file or with a file outside the repository, instead of pointing at the project folder or a `../` path.
- A scan cache entry with a missing or damaged header is replaced by the next run instead of leaving that scan uncached.
- A `fix --record-reversal` run that fails and restores every file no longer leaves a receipt listed as planned in history.
