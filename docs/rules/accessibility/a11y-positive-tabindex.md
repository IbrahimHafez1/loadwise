---
id: a11y-positive-tabindex
title: a11y-positive-tabindex
description: "A positive tabindex reorders keyboard focus away from the visual order."
checker: accessibility
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

A positive tabindex reorders keyboard focus away from the visual order.

## How to review or fix

Review whether the focus order can come from the markup order. Use `tabIndex={0}` when the element must stay keyboard-focusable and is not focusable on its own, such as a `div`. Remove the attribute when the element is naturally focusable, such as a `button`, or should leave the Tab order. Use -1 only for an element that script focuses and Tab should skip.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-positive-tabindex": "off" }
}
```
