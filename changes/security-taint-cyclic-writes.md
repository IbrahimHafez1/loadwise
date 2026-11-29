---
section: Fixed
---

Security scans reuse clean taint lookups during cyclic object writes, including when dependencies resolve without finding a source. Discovering a value invalidates provisional lookups so scans can still trace request data through cycles.
