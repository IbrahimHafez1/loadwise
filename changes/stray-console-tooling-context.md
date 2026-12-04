---
section: Fixed
---

- Keep operator script output and build-only Vite plugin output out of stray-console findings when the source identifies their execution context. Production handlers in the same module still receive findings.
- Honor an explicit Oxlint `no-console` exception on the next line.
