---
id: a11y-aria-role-missing-checked
title: a11y-aria-role-missing-checked
description: "A custom checkbox or switch does not expose its checked state."
checker: accessibility
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A non-native control explicitly declares the checkbox or switch role without exposing aria-checked. A native checkbox supplies the state itself.

## How to review or fix

Expose the actual checked state with `aria-checked`, or use a native checkbox. An explicit false value passes.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-aria-role-missing-checked": "off" }
}
```
