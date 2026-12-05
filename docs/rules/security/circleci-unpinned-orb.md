---
id: circleci-unpinned-orb
title: circleci-unpinned-orb
description: "A CircleCI orb is used at the moving @volatile or a dev: version."
checker: security
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

An entry under `orbs:` at `@volatile` (the latest published version) or at a `@dev:` version, which the orb's publishers can replace at any time. Orb commands and jobs run with the project's environment variables and contexts. [CircleCI docs](https://circleci.com/docs/orb-intro/)

Not flagged: orbs in the `circleci` namespace, inline orbs, and released versions. A major or minor version such as `@4` or `@4.1` also floats to new releases but is not reported, because published orb versions themselves cannot change.

```yaml
orbs:
  slack: example/slack@4.13.3
```

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "circleci-unpinned-orb": "off" }
}
```
