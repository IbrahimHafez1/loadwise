---
id: a11y-input-missing-autocomplete
title: a11y-input-missing-autocomplete
description: "An input for personal data has no autocomplete, so browsers cannot fill it in for people who find typing hard."
checker: accessibility
group: "Rules"
impact: low
fixable: manual
---

## What it flags

An input for personal data has no autocomplete, so browsers cannot fill it in for people who find typing hard.

## How to review or fix

Review what the field collects and add the matching `autocomplete` token, such as `email`, `tel` or `postal-code`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-input-missing-autocomplete": "off" }
}
```
