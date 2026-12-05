---
section: Security
---

Harden fix writes, glob matching and the shared `check` pass. A fix now re-resolves its target just before the final rename and refuses the write if a folder on the path was swapped for a link meanwhile. Config ignores, workspace lists and tool-config globs now match in time linear in the path, so a pattern of many `*` can no longer stall a scan. When one checker fails while reporting in the shared `check` child, the other checkers keep their results and only the failed one is reported as incomplete.
