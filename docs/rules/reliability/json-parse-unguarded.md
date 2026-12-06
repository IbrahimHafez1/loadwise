---
id: json-parse-unguarded
title: json-parse-unguarded
description: "JSON.parse reads outside input without a local catch. Malformed input throws unless a caller handles the error."
checker: reliability
group: "Source rules"
impact: medium
fixable: inline
---

## What it flags

`JSON.parse` of request, queue-message, file, fetch, storage or environment input outside a try/catch. Framework handlers that turn a throw into a 500, startup parses, and exported file readers in CLI tooling are contextual. Check how commands handle a file reader's error before changing its contract.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "json-parse-unguarded": "off" }
}
```
