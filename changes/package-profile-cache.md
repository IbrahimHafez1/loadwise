---
section: Fixed
---

`loadwise perf --watch` and the language server now pick up `package.json` changes when classifying a file's runtime (browser, server or CLI package). Previously a dependency or `bin` change kept the old classification until the process restarted. The cached package profile now records the manifest's modification time and size and is re-read when they change; each manifest is checked once per scan.
