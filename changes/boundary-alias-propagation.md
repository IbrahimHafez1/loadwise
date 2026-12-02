---
section: Fixed
---

Replace the repeated full-list fixed-point scan in `aliasCandidateNames` (`lib/reliability/boundary-access.ts`) with a dependency-indexed worklist queue so alias candidate propagation runs linearly regardless of declaration order.
