---
section: Fixed
---

Scoped `go-sql-sprintf-injection` in Go SQL calls to inspect only the SQL text argument (including after `ctx` in `*Context` methods) so formatting a bound parameter no longer triggers a false positive.
