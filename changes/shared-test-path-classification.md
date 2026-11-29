---
section: Fixed
---

- Source rules use the same classification for tests, fixtures, helpers, and end-to-end tests. This includes conventional spec directories, integration tests, Cypress files, and TypeScript declaration tests.
- Per-file rules judge a file within its owning project, so a directory above the project named `test` cannot suppress a production finding.
- Declared workspaces under `quality/testing` or `quality/environments` retain their helper role when the package is nested more deeply. Production packages outside those workspace paths keep their findings in the default report.
- Workspace declaration edits refresh test context under existing project roots. Playwright configuration and setup filenames count as test helpers.
