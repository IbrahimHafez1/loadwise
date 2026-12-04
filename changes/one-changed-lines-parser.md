---
section: Changed
---

- `--staged`, `--changed-since` and `--uncommitted` read git through one parser for every checker. Performance, security and the `check` scope now match source extensions case-insensitively, so an edited `Upper.TS` is checked, and they no longer scan a file whose only change was deleted lines, since no remaining line can hold a changed finding.
- Changed-line filters ignore git `textconv` filters for maintainability too, so changed line numbers always refer to the file itself.
- Maintainability reports a git failure the way the other checkers do (`--staged could not read git changes: ...`, `git must be on PATH.`), stops a git read after 60 seconds in every checker, and rejects an empty `--changed-since` ref before calling git.
