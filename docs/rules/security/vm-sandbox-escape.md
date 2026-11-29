---
id: vm-sandbox-escape
title: vm-sandbox-escape
description: "Node `vm` or `vm2` executes dynamic code or an untrusted context, risking sandbox escape and host RCE."
checker: security
group: "Rules"
impact: critical
fixable: manual
---

## What it flags

The rule identifies `vm2` constructors and calls to Node's `vm` module that use dynamic code or untrusted context. When the analyzer cannot trace who supplies the code or context, it reports the call as contextual so you can verify its inputs.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "vm-sandbox-escape": "off" }
}
```
