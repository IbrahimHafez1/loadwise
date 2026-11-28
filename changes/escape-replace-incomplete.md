---
section: Added
---

Security rule `escape-replace-incomplete` flags hand-written string escapes that leave input unescaped: a `replace` with a one-character string or non-global regex pattern that escapes only the first match, and a backslash escape of a delimiter (`replaceAll('|', '\\|')`) with no earlier backslash escape. Only string receivers are reported. No fix: a human decides.
