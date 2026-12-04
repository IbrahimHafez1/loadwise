---
section: Changed
---

- A `--workspace` path that leaves the project, such as `../other` or a link to a folder outside it, now fails with "Workspace packages must stay within the configured project." instead of "matches no workspace package".
- Runs with `--workspace` skip the scan cache, so repeating the same workspace-scoped check scans again.
