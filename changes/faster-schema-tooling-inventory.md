---
section: Fixed
---

Large TypeScript projects scan faster again. The per-program import inventory behind the schema-tooling check now runs only when a performance scan of a single project without references can use it, and resolves all import specifiers in one compiler request, so `--only a11y` and projects with references no longer pay for it. Findings are unchanged.
