---
section: Fixed
---

`ssrf-request-url` no longer trusts an SSRF-filtering agent set on a `const` options object that is mutated (`Object.assign(options, ...)`, `options.httpsAgent = undefined`) or aliased before the request, so the finding is no longer hidden.
