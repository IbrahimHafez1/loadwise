---
section: Added
---

Reliability rule `crlf-unsafe-line-split` flags file text split on a literal `'\n'` whose lines are then compared exactly (`===` against a string, `endsWith`, a `$`-anchored regex, `lines.indexOf` or `lines.includes`), because each line keeps the `\r` of a CRLF line ending and the comparison never matches. It reports at the contextual level only, since LF-only files compare as intended. No fix: split on `/\r?\n/` or normalize the line endings first.
