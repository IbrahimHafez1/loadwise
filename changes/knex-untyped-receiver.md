---
section: Fixed
---

Knex raw-text detection now recognises `<dependency>.knex.raw(...)` when the dependency is untyped, such as a destructured plain-JS constructor parameter. Annotated receivers and bound-value calls behave as before.
