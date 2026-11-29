---
section: Fixed
---

`http-call-without-timeout` reads a single non-URL argument of a direct Axios call as its config, so the fix no longer appends an argument that Axios ignores. Writes to a shared options object are now read from the syntax tree, including compound, destructured, aliased, `Reflect` and later-in-loop writes, including writes by a helper imported from another project file. The fix is withheld under `satisfies` or a local `AbortSignal` and marks a body supplied through a spread for review. A self-referencing const URL no longer overflows the scan.
