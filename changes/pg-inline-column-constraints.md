---
section: Fixed
---

Capture inline `FOREIGN KEY` and `CHECK` constraints on PostgreSQL `ADD COLUMN` operations so `migration-constraint-not-valid` reports non-null/computed foreign keys and inline checks while keeping nullable default-free foreign keys clean.
