---
id: child-process-without-error-listener
title: child-process-without-error-listener
description: "A child process can fail to start before emitting exit. Handle its failure through an error listener or an exec callback."
checker: reliability
group: "Source rules"
impact: high
fixable: manual
---

## What it flags

A `spawn()` or `fork()` child process (or an `exec`/`execFile` call with no callback) from `child_process` never gets a `child.on('error', ...)` listener and is not passed to other code. An unhandled spawn or fork error can crash the parent. Node installs an internal error listener for `exec` and `execFile`. A failed launch can skip the exit event, leaving code that waits only for exit unsettled.

## How to review or fix

Add the listener, or wait with `events.once(child, 'exit')`, which rejects on `'error'`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "child-process-without-error-listener": "off" }
}
```
