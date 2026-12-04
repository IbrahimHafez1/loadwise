---
section: Changed
---

**Breaking:** Honor the configured minimum cost when reviewing bcrypt password hashing. If a configuration sets `minCost` above 31, change it to a supported value before upgrading.
