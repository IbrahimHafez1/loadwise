---
id: migration-mysql-lock-unspecified
title: migration-mysql-lock-unspecified
description: "A MySQL ALTER does not state its LOCK level."
checker: reliability
group: "Migration safety"
impact: high
fixable: inline
related: [migration-mysql-table-copy]
---

## What it flags

A MySQL `ALTER TABLE` or `CREATE INDEX` on an existing table lacking both `ALGORITHM=INSTANT` and `LOCK=NONE`. An explicit lock such as `LOCK=SHARED` can still block writes. Detected table copies are reported under `migration-mysql-table-copy`. This rule skips statements that only rename a table.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "migration-mysql-lock-unspecified": "off" }
}
```
