---
section: Fixed
---

Entry-point paths read from tool configs (mocha, jest and other config files, an ancestor monorepo's package.json `workspaces` or pnpm-workspace.yaml, and drizzle schemas) use the shared glob dialect. Nested brace alternatives such as `{unit,{e2e,smoke}}` now expand fully, a character class no longer matches a slash, and a pattern with an invalid class such as `[z-a]` matches that text literally instead of matching nothing. Config `ignore`, `overrides` and workspace patterns are unchanged.
