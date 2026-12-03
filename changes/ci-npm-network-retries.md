---
section: Fixed
---

CI no longer fails the editor package job or the tarball smoke on one npm registry timeout: installs prefer the warm cache and retry fetches, and the smoke retries its install once after a network failure.
