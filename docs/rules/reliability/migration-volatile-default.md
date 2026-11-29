---
id: migration-volatile-default
title: migration-volatile-default
description: "A column is added with a volatile default, which rewrites the table."
checker: reliability
group: "Migration safety"
impact: high
fixable: inline
related: [migration-not-null-without-default]
---

## What it flags

Adding a PostgreSQL column with a volatile default that can rewrite the table under an exclusive lock.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "migration-volatile-default": "off" }
}
```
