---
section: Fixed
---

- With the native engine, a file holding a `let` or `var` variable passed to `process.on('uncaughtException', ...)` is analysed again instead of being skipped with `ts.getCombinedNodeFlags is not a function`, which had dropped every reliability rule for that file.
- With the native engine, an Angular component whose `templateUrl` names a template file is analysed again instead of being skipped with `Cannot read properties of undefined (reading 'readFile')`.
