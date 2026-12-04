---
section: Fixed
---

Large projects scan faster with the TypeScript 7 native engine. The first symbol lookup in a file now resolves the callee and the method receiver of every call in that file in a few batched compiler requests. Previously each one was a separate request. On the n8n monorepo this cuts compiler round trips from about 1,060,000 to 226,000 for `loadwise perf`. Findings are unchanged.
