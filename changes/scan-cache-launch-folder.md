---
section: Fixed
---

The scan cache no longer replays a stale report when a scan reads sources from outside the repository.

- A checker that follows an import to a source file outside the Git repository, for example to `../shared/util.ts` from a repository scanned out of a parent folder, now runs afresh each time instead of storing its report.
- The same holds for JSON modules, manifests, configs and Prisma schemas read from outside the repository unless the cache key already holds them, for sources read asynchronously, and for reads through a link that leads out of the repository, `node_modules` included.
- A scan also misses when a `node_modules` install, `package.json`, `lerna.json` or `pnpm-workspace.yaml` in any folder above the repository changes, wherever it was launched from.
- A linked file in the repository is keyed by its target's contents, and a linked folder that points outside the repository turns the cache off for that scan.
- `--uncommitted` runs are no longer cached, so committing the scanned changes no longer replays the earlier report.
- On Windows with `core.autocrlf`, unchanged files checked out with CRLF line endings are identified by their Git blob instead of being read and hashed again.
- Changed-line maintainability scans leave rules turned off in the config out of `skippedRules`, `partialRules` and the skipped-rules note, and print no note when nothing enabled was skipped. `dependency-cycle` is no longer reported as partly checked when every source file changed.
- `rel contracts` no longer starts one `git show` per file missing at the base, or re-reads tRPC initializer files the batched base read already returned.
