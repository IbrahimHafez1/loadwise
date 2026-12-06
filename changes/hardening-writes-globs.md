---
section: Security
---

Harden fix writes, glob matching and the shared `check` pass. A fix now checks that each staged file resolves inside the checked folder before the file receives any text. It also refuses to replace a target that no longer resolves to itself. Config ignores, workspace lists and tool-config globs now match in time linear in the path, with bounded cache memory, so a pattern of many `*` can no longer stall a scan. When one checker fails while reporting in the shared `check` child, the other checkers keep their results, and the failed checker is named and reported as incomplete. An unexpected error still reaches crash reporting.
