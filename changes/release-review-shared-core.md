---
section: Fixed
---

- `--staged`, `--changed-since` and `--uncommitted` no longer count unchanged lines between two nearby edits as changed when git config sets `diff.interHunkContext`.
- SARIF results and GitHub annotations for a finding without a file, or with a file outside the repository, now point at line 1 of the scanned project's `package.json` (or `Gemfile`), its `loadwise.config.json`, or the repository's `package.json`, instead of the project folder or a `../` path, so GitHub code scanning still shows them. SARIF marks these results with `properties.loadwiseLocation: "fallback"`. When none of those files exists, the result has no location.
- SARIF skipped-file notifications name the file by the same repository-relative path as their location.
- `--staged`, `--changed-since` and `--uncommitted` keep the path of a file that git reports as a pure copy, as they already did for a pure rename.
- A scan cache entry with a missing or damaged header is replaced by the next run instead of leaving that scan uncached.
- A valid scan cache entry is still used when its timestamp cannot be updated, such as on a read-only cache mount.
- When the cache directory or a folder above it is owned by another user or writable by group or others, the scan cache is still turned off, and `loadwise check` now prints one note naming that folder instead of turning the cache off silently.
- A `fix --record-reversal` run that fails and restores every file no longer leaves a receipt listed as planned in history.
- `agent history` reports `enabled: true` only after `agent init` or in an agent session. A single `fix --record-reversal` run no longer turns it on.
