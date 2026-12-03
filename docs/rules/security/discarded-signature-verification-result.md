---
id: discarded-signature-verification-result
title: discarded-signature-verification-result
description: "A standalone call discards the result of Node.js synchronous signature verification."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A standalone four-argument call to Node.js `crypto.verify()` discards the boolean verification result. Check that result before accepting the signed data, or return it to the caller. Calls using the callback overload deliver the decision to the callback.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "discarded-signature-verification-result": "off" }
}
```
