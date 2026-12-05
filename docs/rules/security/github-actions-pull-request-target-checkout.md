---
id: github-actions-pull-request-target-checkout
title: github-actions-pull-request-target-checkout
description: "A pull_request_target or workflow_run workflow checks out the pull request code with the base repository secrets."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A workflow in `.github/workflows/` triggered by `pull_request_target` or `workflow_run` with an `actions/checkout` step whose `ref` or `repository` input points at the pull request's code: `github.event.pull_request.head.sha`, `head.ref`, `head.repo.full_name`, `merge_commit_sha`, `github.head_ref`, a `refs/pull/` or `pull/${{ github.event.number }}/` ref, or `github.event.workflow_run.head_sha`, `head_branch` or `head_repository.full_name`, in any letter case. A step is reported once even when both inputs point at the pull request. These triggers run with the base repository's secrets and a write token, so any build, install or test script in the checked-out code runs with them too (a "pwn request"). [GitHub Security Lab](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/)

Not flagged: the same checkout under `pull_request`, and a `pull_request_target` checkout of the base ref or with no `ref`.

Build untrusted code in a `pull_request` workflow, and if a privileged step must follow, pass its results through an artifact to a separate `workflow_run` job that does not execute them.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "github-actions-pull-request-target-checkout": "off" }
}
```
