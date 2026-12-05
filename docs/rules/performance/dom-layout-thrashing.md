---
id: dom-layout-thrashing
title: dom-layout-thrashing
description: "A loop reads layout metrics and mutates DOM styles or classes, forcing a reflow on each iteration."
checker: performance
group: "Source checks"
impact: medium
fixable: manual
---

## What it flags

A loop reads layout metrics and mutates DOM styles or classes, forcing a reflow on each iteration.

A `forEach` callback over an array or `NodeList` counts as a loop body. An async callback runs once per element only up to its first `await`, so only the statements before the first one that may wait are checked.

For a binary search that writes a text prefix, measures that same element and uses the measurement to shrink the search interval, the rule gives contextual advice. Review whether an off-DOM measurement can preserve the result. In this pattern, the next prefix depends on the current measurement.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "dom-layout-thrashing": "off" }
}
```
