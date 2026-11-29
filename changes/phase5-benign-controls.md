---
section: Fixed
---

`json-stringify-in-loop` no longer reports a per-item string saved to a `const` only to be pushed or written, or serialization in a `for...of` iterable. `unbounded-promise-all` no longer reports a declared readonly tuple property that is mapped or passed to `Promise.all`, directly or through `const` aliases and destructuring. The tuple's length does not cover its elements or `flatMap` output.
