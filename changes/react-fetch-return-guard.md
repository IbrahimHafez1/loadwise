---
section: Fixed
---

Withhold the generated `react-fetch-in-effect-no-abort` cleanup edit when a conditional or nested effect-level `return` after `fetch()` can bypass cleanup, while preserving early returns before `fetch()` and returns inside nested callbacks.
