---
id: migration-column-type-rewrite
title: migration-column-type-rewrite
description: "A migration changes a column type in a way that rewrites the table."
checker: reliability
group: "Migration safety"
impact: critical
fixable: inline
related: [migration-table-rewrite-command]
---

## What it flags

A PostgreSQL column type change that can rewrite the table and rebuild its indexes under an exclusive lock.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "migration-column-type-rewrite": "off" }
}
```
