---
section: Added
---

Reliability rule `crlf-unsafe-line-split` flags file text split on a literal `'\n'` whose lines are then compared exactly (`===` against a string, `endsWith`, an end-anchored regex with a literal suffix, `lines.indexOf` or `lines.includes`), because terminated lines keep the `\r` of a CRLF line ending and can change the result of the comparison. It reports at the contextual level only, since LF-only files compare as intended. No fix: split on `/\r?\n/` or normalize the line endings first.
