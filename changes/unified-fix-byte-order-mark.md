---
section: Fixed
---

`loadwise fix --yes` and `--all` no longer stop with "the code at line 1 changed since the scan. No fixes applied." when a fix edits the first line of a file that starts with a UTF-8 byte order mark. The mark and the file's line endings are kept.
