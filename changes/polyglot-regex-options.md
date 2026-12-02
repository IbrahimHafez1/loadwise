---
section: Fixed
---

Detect fixed regex compilations inside loops when constant regex flags or options (`re.*`, `Pattern.*`, `RegexOptions.*`) are passed, while leaving dynamic per-iteration options unflagged.
