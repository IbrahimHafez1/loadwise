---
id: ssrf-redirect-bypass
title: ssrf-redirect-bypass
description: "An outbound HTTP request with a dynamic URL does not disable redirects, allowing SSRF allowlist bypasses."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

An outbound HTTP request with a dynamic URL does not disable redirects (`redirect: 'error'` / `'manual'` or `maxRedirects: 0`), allowing SSRF allowlist bypasses.

A request to a fixed HTTP origin and path whose only request-derived parts are encoded query fields is reported at the contextual level, unless a redirect-like field (`next`, `redirect_uri`, `callback`, ...) carries request data or a value the rule cannot show is fixed. Literals, templates of fixed parts, `const` chains and imported constants count as fixed. For `fetch`, the options may set `method` to a literal and `headers`, `body`, `signal`, `cache`, `credentials` or `keepalive`; other options keep the default level.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "ssrf-redirect-bypass": "off" }
}
```
