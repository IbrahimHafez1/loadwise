---
section: Changed
---

The `double-type-assertion` rule reports `as unknown as T` again when `T` is a bare type parameter with an `extends` constraint, because a plain `as T` is already checked against that constraint. Unconstrained type parameters, composite targets such as `Partial<Row>` and values whose own type is another type parameter stay skipped.
