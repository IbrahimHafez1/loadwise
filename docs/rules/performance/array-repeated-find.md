---
id: array-repeated-find
title: array-repeated-find
description: "An array is searched with find or findIndex repeatedly where a Map lookup would do."
checker: performance
group: "Source checks"
impact: medium
fixable: inline
related: [rebuild-lookup-in-loop, array-repeated-membership]
---

## What it flags

Repeated linear lookups or rebuilt indexes.

When the lookup array and the iteration input are separate parameters of the same function, a configuration-like name does not by itself make the lookup contextual.

A route lookup receives contextual advice when an unchanged `routeStrategies` or `strategiesForRoute` list selects a keyed entry from a same-file `const strategies = {}` registry in a conditional with an empty-array fallback. The registry can grow through registrations, so review workloads where it does. Parameters, database reads, and opaque factories do not receive this classification.

## How to review or fix

Reuse a Set or Map if inputs are stable and enough lookups justify construction. Preserve first-match semantics with duplicate keys.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "array-repeated-find": "off" }
}
```
