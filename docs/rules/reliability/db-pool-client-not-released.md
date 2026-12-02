---
id: db-pool-client-not-released
title: db-pool-client-not-released
description: "A locally checked-out database connection can leave its scope without being released."
checker: reliability
group: "Source rules"
impact: high
fixable: none
---

## What it flags

A local checkout through `pg.Pool.connect()` or the mysql2 promise API's `pool.getConnection()` that can leave without returning its connection to the pool.

## How to review or fix

Keep work that uses the connection inside a `try` block and release it in `finally`. If a separate owner needs the connection, make the ownership transfer explicit and ensure that owner releases it. A pool query manages its own checkout.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "db-pool-client-not-released": "off" }
}
```
