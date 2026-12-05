---
id: reduce-copy-accumulator
title: reduce-copy-accumulator
description: "A reduce callback copies its growing accumulator on every step."
checker: performance
group: "Source checks"
impact: medium
fixable: inline
related: [loop-copy-accumulator, filter-for-existence]
---

## What it flags

Copying a growing result or allocating a filtered array for a boolean test.

When the reduced list is a function parameter and every call to that function in the project (outside tests) passes an array literal of at most 16 items, the finding appears only with `--include-contextual`. A caller the type checker cannot resolve, more than 20 call sites, or a name defined in more than 25 files keeps the finding. Calls through a function passed as a value are not seen.

## How to review or fix

Consider a private accumulator or a short-circuiting predicate.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "reduce-copy-accumulator": "off" }
}
```
