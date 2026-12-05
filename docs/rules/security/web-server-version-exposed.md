---
id: web-server-version-exposed
title: web-server-version-exposed
description: "An Nginx or Apache config explicitly adds the server version to response headers."
checker: security
group: "Rules"
impact: low
fixable: manual
---

## What it flags

An explicit Nginx `server_tokens on;` or an Apache `ServerTokens` value of `Full`, `OS`, `Minor`, `Min` or `Minimal`, which add the exact server version to the `Server` header and error pages. Leaving the directive out is not reported. Impact is low: hiding the version slows down matching the server to known vulnerabilities but does not fix them.

```nginx
server_tokens off;
```

No automatic fix: a human decides.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "web-server-version-exposed": "off" }
}
```
