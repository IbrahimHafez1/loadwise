---
section: Fixed
---

Security scans reuse clean taint lookups during cyclic object writes. A lookup is retried when a dependency finishes or another lookup resolves a value, so the scan can still trace request data through cycles.
