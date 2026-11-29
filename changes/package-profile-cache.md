---
section: Fixed
---

The language server now picks up `package.json` changes when classifying a file's runtime (browser, server or CLI package), because it restarts its `perf --watch` process when a manifest changes. A standalone `loadwise perf --watch` process re-reads a changed manifest on its next refresh, such as after a source, config or policy edit; a manifest edit alone may not trigger one. Previously a dependency or `bin` change kept the old classification until the process restarted. The cached package profile now records the manifest's modification time and size and is re-read when they change; each manifest is checked once per synchronous analysis pass.
