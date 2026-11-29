---
id: async-callback-unhandled-rejection
title: async-callback-unhandled-rejection
description: "An async callback given to an event emitter, timer or scheduler has no error handling, so a rejection is unhandled."
checker: reliability
group: "Source rules"
impact: high
fixable: inline
---

## What it flags

An async callback given to `.on`/`.once`, a timer, `process.nextTick` or `cron.schedule` awaits outside a try/catch; nothing handles its promise, so a rejection crashes Node 15+.

## How to review or fix

Fix (review): wrap the body, through its last statement that awaits, in try/catch that logs the error. Statements after that one stay outside the try, so they still run when the awaited work fails. No fix is offered when those statements read a variable declared in the wrapped part.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "async-callback-unhandled-rejection": "off" }
}
```
