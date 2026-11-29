---
id: a11y-link-text-not-descriptive
title: a11y-link-text-not-descriptive
description: "A link says only \"click here\" or \"read more\", so it means nothing out of context."
checker: accessibility
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

A link says only "click here" or "read more", so it means nothing out of context.

## How to review or fix

Review where the link goes and rewrite its text to name the destination, or add an `aria-label`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-link-text-not-descriptive": "off" }
}
```
