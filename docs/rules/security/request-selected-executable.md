---
id: request-selected-executable
title: request-selected-executable
description: "Request input selects the program at a resolved process-launch API."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

Reports when a traced request value reaches the executable position of a recognized `node:child_process` or execa call. A fixed executable with request data passed only in its argument array is outside the executable-selection check. The `command-injection` rule handles arguments passed to a shell when the checker can establish that a shell is enabled. An unresolved options spread can make the effective `shell` setting unknown, leaving argument-only input unreported. [Node.js child process API](https://nodejs.org/api/child_process.html)

Resolve external choices to fixed executable names or paths through an explicit approved mapping. Trusted constants, finite mappings and untraced configuration stay quiet where the scanner can distinguish them. The finding is contextual and has no automatic edit.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{ "rules": { "request-selected-executable": "off" } }
```
