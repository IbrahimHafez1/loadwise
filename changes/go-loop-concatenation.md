---
section: Fixed
---

Keep Go loop concatenation findings focused on string operands and string accumulators. Strings used inside numeric calls or map indexes no longer count as operands of the surrounding addition. Refs #548.
