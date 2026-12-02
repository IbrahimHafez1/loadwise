---
id: migration-missing-lock-timeout
title: migration-missing-lock-timeout
description: "A migration statement takes a lock with no lock_timeout set."
checker: reliability
group: "Migration safety"
impact: high
fixable: inline
---

## What it flags

The first locking statement in a migration without a known positive `lock_timeout`. A session setting can survive a commit. A transaction-local setting expires at the end of its transaction. Zero disables the timeout, and a reset restores the configured default.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "migration-missing-lock-timeout": "off" }
}
```
