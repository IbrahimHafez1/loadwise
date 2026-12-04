---
section: Added
---

- Report promise-returning predicates passed to native synchronous array methods. Without `strictNullChecks`, only async function predicates are reported, so a presence check on an optional promise field stays quiet.
- Report async executors passed to the built-in Promise constructor.
