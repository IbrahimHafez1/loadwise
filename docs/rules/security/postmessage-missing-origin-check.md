---
id: postmessage-missing-origin-check
title: postmessage-missing-origin-check
description: "postMessage targets '*', or a window message listener reads event.data without checking origin or source."
checker: security
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

postMessage targets '*', or a window message listener reads event.data without checking origin or source.

Literal bracket names such as `window['postMessage'](...)`, `window['addEventListener'](...)` and `event['origin']` are read like dot names. A listener that reads the event through a computed key is not reported.

Use `--include-contextual` to see sender-validation advice for listeners whose only proven effects are browser console output or a bounded iframe dimension update. A listener that grows application state, uses an unbounded dimension, or has another unverified effect remains in the default report. Check the sender independently of what the listener does with the message.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "postmessage-missing-origin-check": "off" }
}
```
