---
id: node-event-listener-leak
title: node-event-listener-leak
description: "An event listener is registered inside a repeated or per-request context without matching cleanup."
checker: performance
group: "Source checks"
impact: high
fixable: manual
---

## What it flags

`.on()`, `.addListener()`, or `.addEventListener()` is registered in a request handler, loop, or lifecycle hook without cleanup.

For example, calling `sharedSocket.on('close', handler)` on every iteration accumulates handlers on the same socket. The rule recognizes cases where each iteration creates its own Node.js socket. It also recognizes a registry's bulk registration method forwarding caller-supplied listeners to its own registration method with a corresponding removal API.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "node-event-listener-leak": "off" }
}
```
