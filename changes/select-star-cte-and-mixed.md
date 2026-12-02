---
section: Fixed
---

Parse top-level `SELECT` projections past CTEs, comments, and string literals in `sql-select-star-in-query` while preserving `COUNT(*)` exemptions and full-template `LIMIT 1` detection.
