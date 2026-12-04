---
section: Fixed
---

Dependency advisory scans no longer count the project's own Cargo crates, path dependencies and Bun `workspace:`, `link:` and `file:` packages as skipped identities, so they no longer block `--write-baseline`. Replaced, git and private-registry identities still do.
