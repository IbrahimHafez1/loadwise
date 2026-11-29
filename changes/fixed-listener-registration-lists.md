---
section: Fixed
---

`node-event-listener-leak` no longer reports a listener registered in a `for...of` loop or an arrow-function array callback (such as `forEach`) over a fixed list of string or number literals, either inline or a file-local `const` that is only iterated. `function` callbacks, arrow callbacks that can receive the list itself, and lists that are exported, mutated, passed elsewhere or shared as script globals are still reported. So are these loops inside a request handler (unless they register on a request-scoped emitter such as `req`) or another repeated context.
