---
section: Fixed
---

`service-query-in-loop` no longer reports a not-found validation loop that calls a helper only for ids missing from a lookup built from a batched read, when the helper throws on that miss and so makes at most one query. This includes a helper that throws through a call whose return type is `never`, even after other awaited calls in the helper (#1085).
