---
section: Changed
---

- Config `ignore`, `overrides[].files` and workspace package patterns now accept `[abc]`, `[a-z]` and `[!abc]` character classes. A class matches one character other than a slash, and still matches its bracketed text literally, so folders such as Next.js `app/[id]` keep matching.
- Entry-point paths read from tool configs (mocha, jest and other config files, package.json `workspaces`, pnpm-workspace.yaml and drizzle schemas) use the same glob dialect, so nested brace alternatives such as `{unit,{e2e,smoke}}` expand fully and a pattern with an invalid class such as `[z-a]` matches that text literally instead of matching nothing.
