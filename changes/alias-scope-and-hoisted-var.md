---
section: Fixed
---

- `unbounded-list-query` follows a query result's local only through the binding it declares. A same-named local in a nested block or callback, an outer variable the query's branch shadows, or an object key such as `{ rows: rows.length }` no longer makes the query look like a list response.
- `unused-import` treats a `var` declared anywhere in a function body, including in a nested block or loop head, as hiding the import from that whole body. A `var` in a nested function, a block-scoped `let`, and parameter defaults still read the import.
- Fixing an `unused-import` finding removes the other names of the same import only when the scan also reported them, so a name that the configured `jsxFactory` reads is kept.
