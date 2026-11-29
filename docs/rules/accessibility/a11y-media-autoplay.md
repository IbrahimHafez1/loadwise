---
id: a11y-media-autoplay
title: a11y-media-autoplay
description: "A video or audio element plays on its own with sound, so it talks over screen readers."
checker: accessibility
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

A video or audio element plays on its own with sound, so it talks over screen readers.

## How to review or fix

Review whether the media needs to start itself. Remove `autoplay`, or add `muted` or visible `controls`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "a11y-media-autoplay": "off" }
}
```
