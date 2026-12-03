---
id: a11y-button-missing-name
title: a11y-button-missing-name
description: "A native button has no accessible name."
checker: accessibility
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A native button has no direct text and all its literal child elements are hidden. A button with an explicit name or a potentially naming component remains quiet.

The rule skips buttons hidden by inline styles, in statically inert subtrees or initially closed dialogs and popovers, and outside the first summary of collapsed details. Astro buttons are outside this check because the Astro parser does not establish whether they have direct text, including text supplied by `set:text`.

## How to review or fix

Give the button visible text or an accessible label that describes what it does.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-button-missing-name": "off" }
}
```
