---
section: Fixed
---

- Combined checks include standalone reliability findings across the scanned directory. Workspace selectors restrict the sweep to the selected configured packages, and an explicit config keeps it near the sources that config covers.
- A workspace root that publishes its own JavaScript or TypeScript is checked alongside its packages. Configless source discovery leaves nested-config folders to their own compiler settings and blocks fixes when that leaves the selected scan incomplete.
- The compiler engines report missing config root files and continue with the existing sources. Flow syntax skips keep their per-file details in JSON and share one note in the terminal.
