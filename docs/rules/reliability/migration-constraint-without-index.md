---
id: migration-constraint-without-index
title: migration-constraint-without-index
description: "A unique or primary key constraint builds its index while blocking writes."
checker: reliability
group: "Migration safety"
impact: high
fixable: inline
related: [migration-set-not-null-scan, migration-constraint-not-valid]
---

## What it flags

Adding a PostgreSQL `UNIQUE` or `PRIMARY KEY` constraint to an existing table without attaching an existing index with `USING INDEX`. The index build blocks reads and writes. This includes an inline `ADD COLUMN ... UNIQUE` constraint.

For an inline constraint, add the column without `UNIQUE` first. Review a separate concurrent unique index build outside a transaction, then attach the index where PostgreSQL supports it. The staged change needs manual review.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "migration-constraint-without-index": "off" }
}
```
