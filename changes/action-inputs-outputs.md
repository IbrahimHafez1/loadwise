---
section: Added
---

- The GitHub Action accepts `base-sha`, `config`, `baseline`, `workspaces`, `skip`, `min-impact`, `ignore`, `include-contextual` and `online` inputs, and sets `exit-code` and `sarif-file` outputs.
- The GitHub Action caches its built runtime with `actions/cache`. With only an `on: pull_request` trigger, each pull request saves its own copy; also run the workflow on `push` to the default branch to share one cache across pull requests.
