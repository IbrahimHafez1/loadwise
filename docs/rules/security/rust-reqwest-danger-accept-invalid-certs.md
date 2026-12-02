---
id: rust-reqwest-danger-accept-invalid-certs
title: rust-reqwest-danger-accept-invalid-certs
description: "Calling danger_accept_invalid_certs(true) on a reqwest client disables TLS certificate verification."
checker: security
group: "Polyglot source checks"
impact: high
fixable: manual
---

## What it flags

A reqwest client calls `danger_accept_invalid_certs(true)`. Keep certificate verification enabled or configure an explicit root certificate.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "rust-reqwest-danger-accept-invalid-certs": "off" }
}
```
