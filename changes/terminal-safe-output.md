---
section: Security
---

Text output (check, the checker reports, `--fix` diffs and `fix --handoff`) prints each control character from scanned code, such as a terminal escape sequence in a pull request, as a placeholder (U+FFFD) instead of passing it to the terminal. A carriage return that ends a CRLF line is kept. JSON, SARIF and saved reports keep the exact text.
