---
section: Fixed
---

- Reliability checks for files outside a compiler program stay within the chosen workspace folders or near the sources of an explicitly chosen config. The swallowed-error rule skips copied JavaScript bundles and accepts empty catches when success exits to a different path and failure takes a clear fallback.
- A workspace root that publishes its own JavaScript or TypeScript is checked alongside its packages. Configless source discovery leaves nested-config folders to their own compiler settings.
- The compiler engines report missing config root files and continue with the existing sources. Flow syntax skips keep their per-file details in JSON and share one note in the terminal.
