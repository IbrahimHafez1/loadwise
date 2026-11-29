---
section: Fixed
---

Reliability checks recognize assignment in ternary conditions, reversed or bracketed loop bounds, invalid `typeof` switch cases, and bracket access to `Number.NaN`. Locally shadowed `NaN` and `Number` bindings are excluded. `floating-promise` recognizes untyped asynchronous `forEach` calls as diagnostic-only when array behavior is uncertain.
