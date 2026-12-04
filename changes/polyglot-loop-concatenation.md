---
section: Fixed
---

Keep Go, Java and C# loop concatenation findings focused on string operands and string accumulators. Strings used inside numeric calls, numeric expressions or Go map indexes no longer count as operands of the surrounding addition. Refs #548.
