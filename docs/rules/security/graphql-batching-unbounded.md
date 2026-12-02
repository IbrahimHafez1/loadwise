---
id: graphql-batching-unbounded
title: graphql-batching-unbounded
description: "GraphQL query batching is enabled without a batch size, query depth, or cost/complexity limit."
checker: security
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

GraphQL query batching is enabled without a batch size, query depth, or cost/complexity limit.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "graphql-batching-unbounded": "off" }
}
```

`loadwise.config.json` accepts a `maxBatchSize` option for this rule (a positive integer under `options`, next to a required `level`), so the config validates. The check does not read it yet: it reports batching with no batch size, depth or cost limit and does not compare a batch size against `maxBatchSize`.
