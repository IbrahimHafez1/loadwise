---
section: Fixed
---

File identity checks compare exact file ids, so two different files with large NTFS ids are no longer treated as one: `agent init` could skip adding `@AGENTS.md` to `CLAUDE.md`, and the checks that a pending report or review-history record did not change while opening could miss a swap.
