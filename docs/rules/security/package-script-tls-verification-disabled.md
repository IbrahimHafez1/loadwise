---
id: package-script-tls-verification-disabled
title: package-script-tls-verification-disabled
description: "A package.json script turns off TLS certificate verification, for example NODE_TLS_REJECT_UNAUTHORIZED=0 or strict-ssl false."
checker: security
group: "Rules"
impact: medium
fixable: manual
related: [tls-verification-disabled]
---

## What it flags

A `package.json` script that turns off TLS certificate verification: `NODE_TLS_REJECT_UNAUTHORIZED=0`, `strict-ssl false` or `--strict-ssl=false`, `--no-strict-ssl`, Yarn `strictSSL false`, Git `http.sslVerify false` or `GIT_SSL_NO_VERIFY`, and `--insecure`, curl `-k` (also in a flag group such as `-fsSLk`) or `--no-check-certificate` downloads. Anyone on the network path can then impersonate the registry or server the script contacts. Commands that only `echo` or `printf` these words are not reported unless their output is piped or redirected, as in `echo strict-ssl=false >> .npmrc`.

Trust a corporate or development certificate authority with `NODE_EXTRA_CA_CERTS` or the npm `cafile` setting instead.

```json
"build": "NODE_EXTRA_CA_CERTS=./certs/corp-ca.pem next build"
```

No automatic fix: a human decides.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "package-script-tls-verification-disabled": "off" }
}
```
