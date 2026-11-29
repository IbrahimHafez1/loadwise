---
section: Fixed
---

`node-event-listener-leak` no longer reports a listener registered by looping over a fixed list of string or number literals, either inline or a file-local `const` that is only iterated. Lists that are exported, mutated, passed elsewhere or shared as script globals are still reported, as are such loops inside a request handler or another repeated context.
