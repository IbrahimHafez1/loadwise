---
section: Fixed
---

- `json-stringify-in-loop` reports serialization passed to a bare `write()` or `push()` project helper that does not hand its argument on to a stream, array, file or console call, such as one that only collects or compares values. Injected writers and helpers that write the line out stay exempt.
- `unused-export` treats a destructured `await import()` as using the whole module when the target's exported `then` reads `this`, because awaiting binds `this` to the module namespace.
- Performance analysis no longer stops on a file whose method has a string-literal name with regular-expression metacharacters, such as `'a['`, when checking whether project callers rename it.
