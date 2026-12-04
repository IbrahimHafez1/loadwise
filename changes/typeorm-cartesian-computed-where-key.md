---
section: Fixed
---

Performance rule `orm-cartesian-include` no longer discards a TypeORM `where` filter because a sibling key is computed (`[column]: true`), so a proven unique child lookup next to it is still recognized. A non-literal value on a unique column is still not treated as proof. Refs #462.
