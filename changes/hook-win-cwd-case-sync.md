---
section: Fixed
---

Compare parent directory identity case-insensitively on Windows in `hooks/pre-commit.mjs` so fully staged files still sync to the working tree when git runs from an differently cased working directory.
