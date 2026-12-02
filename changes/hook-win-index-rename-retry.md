---
section: Fixed
---

Retry transient Windows index replacement failures (`EPERM`/`EACCES`/`EBUSY`) in `hooks/pre-commit.mjs` with bounded backoff while preserving primary errors on lock cleanup.
