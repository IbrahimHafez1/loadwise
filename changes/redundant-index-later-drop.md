---
section: Fixed
---

`index-redundant-prefix` now applies a later migration's `DROP INDEX` (or `DROP CONSTRAINT`) written as a double-quoted name inside a template literal, so an index removed by a later migration is no longer reported at its original `CREATE INDEX` line. A drop that only appears in `down()` still leaves the finding.
