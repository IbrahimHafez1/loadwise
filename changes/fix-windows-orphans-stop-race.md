---
section: Fixed
---

Record Windows orphan-cleanup `$ended` timestamps after `Stop-Process` so descendants spawned mid-teardown are still caught on the next cleanup round, start AI review rotation from a trusted default-branch workflow when a same-repository PR check is requested, and document the corpus scan improvement rule in `AGENTS.md`.

Windows orphan cleanup waits for the stopped process before recording its exit time and rechecks the process inventory for late children. Watch-worker cleanup allows more time on busy Windows runners.
