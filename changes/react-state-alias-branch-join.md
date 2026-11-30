---
section: Fixed
---

`react-state-mutated-in-place` keeps an alias when all conditional branches give it the same state value and a later awaited mutation can still prove the alias has not been rebound.
