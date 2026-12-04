---
section: Fixed
---

`ssrf-request-url` no longer trusts an SSRF-filtering agent set on a `const` options object that is mutated (`Object.assign(options, ...)`, `options.httpsAgent = undefined`, including from a hoisted function or later in a loop that reuses an options object declared outside it) or aliased (`const alias = options`, passed to an unknown call) before the request, so the finding is no longer hidden. Read-only reuse of the options, logging them and destructuring them keep the suppression, as do writes to fields other than `agent`, `httpAgent`, `httpsAgent` or `dispatcher`, such as `options.headers = ...`.
