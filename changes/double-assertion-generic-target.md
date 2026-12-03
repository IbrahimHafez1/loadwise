---
section: Changed
---

The `double-type-assertion` rule no longer flags `as unknown as T` when the target type uses a type parameter declared by an enclosing function, method or class, because TypeScript cannot relate a value to such a type.
