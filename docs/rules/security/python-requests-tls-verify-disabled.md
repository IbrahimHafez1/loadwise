---
id: python-requests-tls-verify-disabled
title: python-requests-tls-verify-disabled
description: "Calling Python requests with verify=False disables TLS certificate verification."
checker: security
group: "Polyglot source checks"
impact: high
fixable: manual
---

## What it flags

A `requests` call passes `verify=False`. Keep `verify=True` or pass an explicit CA bundle path.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "python-requests-tls-verify-disabled": "off" }
}
```
