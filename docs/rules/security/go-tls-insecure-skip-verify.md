---
id: go-tls-insecure-skip-verify
title: go-tls-insecure-skip-verify
description: "Setting InsecureSkipVerify: true on tls.Config disables TLS certificate verification."
checker: security
group: "Polyglot source checks"
impact: high
fixable: manual
---

## What it flags

A `tls.Config` sets `InsecureSkipVerify: true`. Enable verification or configure an explicit `RootCAs` trust store.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "go-tls-insecure-skip-verify": "off" }
}
```
