---
section: Fixed
---

Use byte-aware bounded `stdout`/`stderr` capture in `scripts/score-corpus.ts` and fail explicitly when scanner output is truncated or exits non-zero with empty `stdout`.
