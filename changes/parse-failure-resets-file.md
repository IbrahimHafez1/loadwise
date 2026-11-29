---
section: Added
---

Reliability rule `parse-failure-resets-file` flags a file that is read and parsed (`JSON.parse`, a YAML, JSON5 or TOML parser, or fs-extra `readJson`) inside a `try` whose `catch` swallows every error and falls back to a default, when the same path is written afterwards, because a file that fails to parse is then overwritten with the default and its contents are lost. A catch that checks for `ENOENT` or `SyntaxError`, rethrows, or moves the broken file aside is not reported, nor are cache and temporary files. It reports at the contextual level only, since resetting state the program can rebuild is often intended. No fix: fall back only when the file is missing, or skip the write when parsing failed.
