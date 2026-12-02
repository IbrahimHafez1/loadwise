---
id: webhook-missing-idempotency-check
title: webhook-missing-idempotency-check
description: "A webhook route inserts rows without visible atomic deduplication by event ID."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

A webhook route inserts rows without visible atomic deduplication by event ID.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "webhook-missing-idempotency-check": "off" }
}
```
