---
id: json-stringify-in-loop
title: json-stringify-in-loop
description: "JSON.stringify runs inside a loop instead of serializing once or streaming."
checker: performance
group: "Source checks"
impact: medium
fixable: manual
---

## What it flags

`JSON.stringify()` runs on repeated loop paths, such as a loop body or a `.map` callback. The rule skips recognized per-item output that depends on the current item or index, such as a mapped return value or a value passed to a console method, pushed to an array or written to a stream. A bare `write()` or `push()` call, such as an injected writer, counts as output unless it is a project function that does not pass its argument on to a stream, array, file or console call. Serialization of a loop-invariant value can still be reported.

For global `fetch` bodies and fields in output records, the rule accepts a direct item or a statically named property of that item. A payload that combines the item with growing shared state still reports a finding in those output shapes. The rule also recognizes console diagnostics immediately followed by a throw that leaves the loop.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "json-stringify-in-loop": "off" }
}
```
