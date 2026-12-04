---
section: Fixed
---

Scans of a monorepo with many tsconfig files are faster again: the native engine lists the workspace packages, their source entries and their installed links once per scan instead of once per config. Findings are unchanged.
