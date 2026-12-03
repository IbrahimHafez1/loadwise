---
section: Fixed
---

`service-query-in-loop` no longer reports a loop that calls a helper only for ids missing from a batched read when the helper throws on that miss through a call whose return type is `never`, even after other awaited calls in the helper (#1085).
