---
id: a11y-nested-interactive
title: a11y-nested-interactive
description: "A native button and link are nested, making their focus and activation ambiguous."
checker: accessibility
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A native button is inside a native link with a literal destination, or a native link is inside a button.

## How to review or fix

Identify the two actions and give each its own control. The finding marks the inner element and includes the enclosing control’s location.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-nested-interactive": "off" }
}
```
