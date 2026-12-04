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

`JSON.stringify()` runs on repeated loop paths, such as a loop body or a `.map` callback. The rule skips recognized per-item output that depends on the current item or index, such as a mapped return value or a value passed to a console method, pushed to an array or written to a stream. Serialization of a loop-invariant value can still be reported.

Typed string payloads immediately consumed by a call and diagnostics immediately followed by a throw that leaves the loop can be recognized as output. Serializing a growing accumulator still reports a finding.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "json-stringify-in-loop": "off" }
}
```
