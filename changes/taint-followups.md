---
section: Fixed
---

Taint analysis no longer treats the second parameter of an ordinary function such as `(root: string, args: ...)` as GraphQL resolver input: a parent parameter annotated as `string`, `number` or `boolean` is not a resolver parent.
