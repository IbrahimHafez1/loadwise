---
id: a11y-aria-hidden-focus
title: a11y-aria-hidden-focus
description: "A control in the Tab order is hidden from assistive technology by aria-hidden."
checker: accessibility
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A native keyboard control or a normally non-interactive element with a static nonnegative tabindex has `aria-hidden="true"` on itself or an ancestor. For example, a button inside `<div aria-hidden="true">` still receives Tab focus, but a screen reader cannot announce it.

## How to review or fix

For an active control, expose it to assistive technology. For a region that should be inactive, prevent keyboard interaction as well, for example with `inert`. Review the intended interaction before changing focus behavior.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-aria-hidden-focus": "off" }
}
```
