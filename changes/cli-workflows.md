---
section: Changed
---

The CLI groups everyday checks, fixes, and rule explanations in help. Unified fixes accept a project directory, project configuration, workspace selection, changed-line filters, and individual finding IDs. Bare `loadwise fix` previews automatic edits and prints a matching apply command. Use `--apply` to write automatic edits and `--uncommitted` on checks or fixes to select local changes since HEAD.

Human-readable checks show the active scope and separate finding locations from their explanations. Fix previews show line-numbered diffs, and summaries group proposed edits, applied edits, and findings that need review. The README demo follows a check, preview, apply, and rescan.
