---
section: Fixed
---

The `regex-from-input` fix is marked for review, so `fix --yes` and `--fix --yes` no longer apply it unattended. Escaping the input turns a search that accepts a pattern on purpose (a wildcard or an alternation) into a literal match, and the fix note and inserted comment now say so.
