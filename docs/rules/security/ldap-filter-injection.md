---
id: ldap-filter-injection
title: ldap-filter-injection
description: "Request data reaches an LDAP search filter without RFC 4515 filter escaping or a filter builder."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

Request data interpolated into the filter of an `ldapts` or `ldapjs` search call, with no RFC 4515 escaping of the value and no filter builder in between.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "ldap-filter-injection": "off" }
}
```
