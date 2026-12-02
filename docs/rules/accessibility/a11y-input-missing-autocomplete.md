---
id: a11y-input-missing-autocomplete
title: a11y-input-missing-autocomplete
description: "An input for personal data has no autocomplete, so browsers cannot fill it in for people who find typing hard."
checker: accessibility
group: "Rules"
impact: low
fixable: inline
---

## What it flags

An input for personal data has no autocomplete, so browsers cannot fill it in for people who find typing hard.

## How to review or fix

For a single static HTML or JSX email input whose type, name and explicit label agree, Loadwise can preview an email token. Verify that the field collects the current user's own address before applying the fix by ID. In the editor, choose **Review fix** to see the ownership check and confirm the edit. Bulk runs keep this edit pending review. Existing tokens and input values are preserved.

Review what the field collects and add the matching `autocomplete` token, such as `email`, `tel` or `postal-code`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-input-missing-autocomplete": "off" }
}
```
