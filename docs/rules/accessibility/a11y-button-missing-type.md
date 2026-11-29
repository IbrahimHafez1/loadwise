---
id: a11y-button-missing-type
title: a11y-button-missing-type
description: "A button with a click handler inside a form has no type, so a click also submits the form."
checker: accessibility
group: "Rules"
impact: medium
fixable: inline
---

## What it flags

A `<button>` with its own click handler (`onClick`, `onclick`) inside a form, or tied to one with `form=`, has no `type`, so a click runs the handler and also submits the form. A typeless button without a click handler is not reported, since it is usually the form's submit button on purpose; neither is a button with a written `disabled` attribute or with spread attributes.

## How to review or fix

Review whether it should submit (`type="submit"`) or only run a click handler (`type="button"`).

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-button-missing-type": "off" }
}
```
