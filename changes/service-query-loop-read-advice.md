---
section: Fixed
---

Performance rule `service-query-in-loop` now suggests the batch that matches the loop: one batch read when the called methods only read, one bulk write when they only write, both when they do both, and "one batched query" when the method names do not say. It used to suggest a bulk write for read-only loops.
