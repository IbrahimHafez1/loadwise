---
id: migration-not-null-without-default
title: migration-not-null-without-default
description: "A NOT NULL column is added without a default, which fails once rows exist."
checker: reliability
group: "Migration safety"
impact: high
fixable: inline
related: [migration-volatile-default]
---

## What it flags

Adding a `NOT NULL` column without a default. PostgreSQL can reject the change when the table has rows, and MySQL can reject inserts from older application versions in strict mode.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "migration-not-null-without-default": "off" }
}
```
