---
section: Fixed
---

Record Windows orphan-cleanup `$ended` timestamps after `Stop-Process` so descendants spawned mid-teardown are still caught on the next cleanup round, switch `ai-review-rotation` from `pull_request_target` to same-repo `pull_request` to avoid public-repo `startup_failure`, and document the corpus scan improvement rule in `AGENTS.md`.
