---
id: python-fixed-regex-in-loop
title: python-fixed-regex-in-loop
description: "A Python loop repeatedly looks up a fixed pattern in the re.compile cache."
checker: performance
group: "Polyglot source checks"
impact: low
fixable: manual
---

## What it flags

A Python loop repeatedly looks up a fixed pattern in the re.compile cache.

## Example

`re.compile("pattern")` with a string literal, in a module that imports `re`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "python-fixed-regex-in-loop": "off" }
}
```
