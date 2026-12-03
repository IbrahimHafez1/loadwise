---
section: Fixed
---

`node-event-listener-leak` no longer reports a listener added in a top-level `for...of` over an array literal (or a `const` bound to one) whose elements are distinct emitter bindings, because each emitter receives one listener once. Loops over dynamic collections, a single emitter, repeated emitters or inside a function are still reported.
