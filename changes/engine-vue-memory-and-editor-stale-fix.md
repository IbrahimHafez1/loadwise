---
section: Fixed
---

- `loadwise perf` on the default/native engine now honours `allowNoSourceFiles` for Vue-only projects (including `"files": []` and configs without `allowJs`), avoiding unexpected errors or fallback notes.
- The JS engine's shared `DocumentRegistry` now bounds live compiler-settings buckets to two LRU keys, preventing unbounded declaration AST memory growth across large monorepos with distinct `tsconfig.json` settings.
- Editor quick fix and fix-all now map lines from the saved snapshot on dirty buffers instead of searching ±200 lines by text, so editing a flagged line no longer applies a stale fix to a different identical line nearby.
