---
id: a11y-img-missing-alt
title: a11y-img-missing-alt
description: "An image has no alt text, so screen readers announce its file name or nothing."
checker: accessibility
group: "Rules"
impact: high
fixable: manual
---

## What it flags

An image has no alt text, so screen readers announce its file name or nothing.

## How to review or fix

For an image submit button, provide its action name, such as `alt="Search"`. A linked image-map area needs its destination described. For an ordinary image, review whether it is informative, which needs descriptive alt text, or decorative, which needs `alt=""`.

## Example from the editor

### Flagged example

```html
<img src="logo.png">
```

### Possible rewrite

```html
<img src="logo.png" alt="Company logo">
```

For an image submit button, describe its action, for example alt="Search". Reserve empty alt text for decorative images.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-img-missing-alt": "off" }
}
```
