---
id: web-server-legacy-tls
title: web-server-legacy-tls
description: "An Nginx or Apache config enables SSLv3, TLSv1 or TLSv1.1."
checker: security
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

Nginx `ssl_protocols` and Apache `SSLProtocol` values that enable `SSLv2`, `SSLv3`, `TLSv1` or `TLSv1.1`. These versions are deprecated by RFC 8996 and open to downgrade and padding attacks. Apache `all` counts as enabling TLSv1 and TLSv1.1 unless a later `-TLSv1` and `-TLSv1.1` remove them; values removed with `-` are not reported.

OpenSSL 3 at its default security level already refuses TLS 1.0 and 1.1, so the practical exposure depends on the TLS library the server is built with. [RFC 8996](https://www.rfc-editor.org/rfc/rfc8996)

```nginx
ssl_protocols TLSv1.2 TLSv1.3;
```

No automatic fix: a human decides.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "web-server-legacy-tls": "off" }
}
```
