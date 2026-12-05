---
id: config-cors-credentials-any-origin
title: config-cors-credentials-any-origin
description: "A web server or hosting config sends Access-Control-Allow-Credentials: true with a wildcard or echoed request origin."
checker: security
group: "Rules"
impact: medium
fixable: manual
related: [cors-credentials-any-origin]
---

## What it flags

Nginx `add_header`, Apache `Header set`, `vercel.json` headers, `netlify.toml` `[headers.values]` and `_headers` blocks that send `Access-Control-Allow-Credentials: true` together with `Access-Control-Allow-Origin: *`, or, in Nginx, with `$http_origin` copied from the request. Both headers must be set in the same block, location, section or path rule.

Browsers reject the literal `*` with credentials, so that pair is a broken policy rather than an open one; it is reported because the common workaround, echoing the request origin, lets any site read credentialed responses. An echoed `$http_origin` is not reported when the file validates it with a `map $http_origin` or an enclosing `if ($http_origin ...)`. [MDN: CORS credentials](https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS#credentialed_requests_and_wildcards)

```nginx
add_header Access-Control-Allow-Origin https://app.example.com always;
add_header Access-Control-Allow-Credentials true always;
```

No automatic fix: a human decides.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "config-cors-credentials-any-origin": "off" }
}
```
