---
id: migration-mysql-table-copy
title: migration-mysql-table-copy
description: "A MySQL ALTER copies the whole table."
checker: reliability
group: "Migration safety"
impact: critical
fixable: inline
related: [migration-mysql-lock-unspecified]
---

## What it flags

A MySQL change to an existing table that requests `ALGORITHM=COPY`, modifies a column definition, drops the primary key, or converts the character set. The copy can block writes.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "migration-mysql-table-copy": "off" }
}
```
