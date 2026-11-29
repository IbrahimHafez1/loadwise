---
section: Fixed
---

- `loadwise check` includes standalone reliability findings across the scanned directory, including outside the compiler config's `include` list. An explicitly chosen config keeps the sweep near its sources. The swallowed-error rule skips copied JavaScript bundles and accepts empty catches when success exits to a different path and failure takes a clear fallback.
- A workspace root that publishes its own JavaScript or TypeScript is checked alongside its packages. Configless source discovery and selected workspace reliability checks leave nested-config folders to their own compiler settings. Direct source fixes stop when skipped nested sources leave the selected configless scan incomplete.
- The compiler engines report missing config root files and continue with the existing sources. Flow syntax skips keep their per-file details in JSON and share one note in the terminal.
