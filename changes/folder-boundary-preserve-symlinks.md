---
section: Fixed
---

Resolve symlinked workspace module targets via `fs.realpathSync.native` so `folder-boundary` enforces boundaries even when TypeScript `preserveSymlinks` is enabled.
