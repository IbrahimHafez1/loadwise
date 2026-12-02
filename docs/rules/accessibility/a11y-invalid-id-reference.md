---
id: a11y-invalid-id-reference
title: a11y-invalid-id-reference
description: "A complete static HTML document contains an ambiguous or missing ID reference."
checker: accessibility
group: "Rules"
impact: high
fixable: manual
---

## What it flags

In a complete static HTML document, an ARIA name or description references a missing or duplicated ID, or a label refers to a duplicated ID.

## How to review or fix

Correct the reference or give its intended target a unique ID. An ambiguous reference includes the locations of the first two matching elements in document order.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-invalid-id-reference": "off" }
}
```
