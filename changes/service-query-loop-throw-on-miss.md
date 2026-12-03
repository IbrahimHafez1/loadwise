---
section: Fixed
---

`service-query-in-loop` no longer reports a not-found validation loop that calls a helper only for ids missing from a lookup built from a batched read, when the helper throws on that miss and so makes at most one query.
