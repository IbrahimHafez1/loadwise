---
id: hardcoded-secret
title: hardcoded-secret
description: "The source supplies a literal credential or cryptographic secret."
checker: security
group: "Rules"
impact: critical
fixable: manual
---

## What it flags

A known credential shape (`sk_live_`, `AKIA...`, `ghp_`, private keys), a string literal used as a JWT, HMAC or session signing key, or a high-entropy value assigned to a secret-named variable or property. Explicit template placeholders (such as `changeme`, `your-secret-here`, or `<token>`), documentation examples and test sources are skipped; placeholder-word literals are still reported when used in runtime `config` files or as `process.env` fallbacks. Low-entropy named values are contextual.

An `Env.schema.secret()` string used only as generated validation source in the AdonisJS-style codemod pattern is contextual. The same string still counts as a credential warning when assigned as a runtime secret.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "hardcoded-secret": "off" }
}
```
