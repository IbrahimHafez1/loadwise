---
section: Changed
---

Checkers started together reuse the repository input fingerprint. Changes to a Git-ignored `tsconfig.json`, `jsconfig.json`, `pnpm-workspace.yaml` or `lerna.json` invalidate cached reports. A repository whose Git listing includes a gitlink (submodule) or embedded repository directory is scanned without the cache.
