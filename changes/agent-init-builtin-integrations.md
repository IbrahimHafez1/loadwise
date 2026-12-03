---
section: Added
---

`loadwise agent init` registers the after-edit hook and the `loadwise` MCP server for each detected AI coding tool from the locally installed package: Claude Code (`.claude/settings.json`, `/loadwise` command, `.mcp.json`, which GitHub Copilot also reads), Gemini CLI (`.gemini/settings.json`), Codex (`.codex/hooks.json`, `.codex/config.toml`), Cursor (`.cursor/mcp.json`) and Devin (`.devin/mcp_config.json`). Every hook runs the same checks and returns the same feedback in that tool's documented format. `--tools` adds a tool without its project folder, `--global` writes the Cline CLI MCP settings, and `--no-edit-hooks`, `--no-mcp`, `--edit-hooks off` and `--mcp off` skip or remove only Loadwise's entries.
