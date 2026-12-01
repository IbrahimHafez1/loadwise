---
section: Fixed
---

The editor maps saved findings, related locations and hovers to unchanged lines in a dirty buffer and withholds ambiguous changed blocks until the next save.
Dirty files larger than 4 MiB receive refreshed locations after saving. Repeated hovers reuse the mapping for the current buffer version.
