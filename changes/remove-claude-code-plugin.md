---
section: Removed
---

The Claude Code plugin and its `loadwise@loadwise` marketplace entry, and the Claude Code `/loadwise` command. Run `npx loadwise agent init` to install the same edit hook in the project; `--edit-hooks off` removes a `/loadwise` command that an earlier version wrote. If you installed the plugin, run `/plugin uninstall loadwise` in Claude Code first; until then `agent init` skips the Claude Code hook so edits are not checked twice.
