---
section: Fixed
---

- `dockerfile-npm-install` no longer reports `npm --package-lock=false install` or `npm --no-package-lock install`; the no-lockfile options count before the subcommand too. It now also reports installs after `if`, `while`, `until`, `then`, `do`, `else` or a `!` negation, after a quoted assignment such as `FOO="a b"`, inside `sh -c "npm install"` (also `bash`, `dash` and `ash`) or `["sh", "-c", "npm install"]`, and with options that take a separate value (`--registry <url>`, `--omit dev`, `--tag next`).
- `github-actions-script-injection` now reports `eval "$TITLE"`, `eval "echo $TITLE"` or `sh -c "$TITLE"` when `TITLE` is set from event text through `env:` (not in comments or printed strings), `toJSON(github.event.workflow_run.head_commit)` and `toJSON(github.event.workflow_run.head_repository)`, and untrusted fields after a quoted `'}}'` in the same expression.
- `github-actions-pull-request-target-checkout` now reports a literal `pull/123/head` ref, and a trusted-code `if:` that is compared again (`(guard) == false`) no longer makes the finding contextual. The GitHub Actions rules now follow YAML aliases on `on:`, `uses:`, `with:` and action inputs, and report them at the alias.
