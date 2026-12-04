---
section: Fixed
---

- `polyglot` now batches file arguments within OS command-line limits, avoiding `spawn ENAMETOOLONG` on Windows when directories have ignore rules.
- `go-sql-query-in-loop` now requires at least one argument on `database/sql` methods so zero-argument `r.URL.Query()` calls are no longer reported.
- `python-sync-requests-in-async` and `python-blocking-sleep-in-async` no longer flag blocking calls wrapped inside `lambda` expressions passed to `run_in_executor` or `asyncio.to_thread`.
- `unbounded-list-query` and `orm-deep-offset` now recognise upper-bound comparisons (`<=`, `<`, `>`, `>=`) and numeric allowlists across alias variables.
