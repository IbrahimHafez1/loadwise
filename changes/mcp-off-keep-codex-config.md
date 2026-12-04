---
section: Fixed
---

`agent init --mcp off` no longer deletes `.codex/config.toml` when the `[mcp_servers.loadwise]` table was its only content. It removes only that table and keeps the file, as it already does for the JSON MCP files.
