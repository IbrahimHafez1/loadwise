---
section: Changed
---

The performance checker no longer reports `orm-query-in-loop` for a loop over chunks whose TypeORM filter is an array of `where` objects that each use `In(chunk)`, including one held in a `const`. It no longer reports `json-stringify-in-loop` for a per-row value bound in the parameters array of a `query` or `execute` call.
