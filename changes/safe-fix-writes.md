---
section: Fixed
---

`--fix` on `perf`, `rel`, `sec` and `a11y` writes files the way `maint --fix` and `loadwise fix` do: each write replaces the file atomically, a byte order mark is kept, and a path or link that leads out of the project's repository (or of an explicitly named file's project) is refused for that fix instead of written through. `maint --fix` now also writes atomically and refuses links that lead out of the project.
