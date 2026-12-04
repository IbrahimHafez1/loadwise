---
section: Fixed
---

- `ssrf-redirect-bypass` reads `maxRedirects`, `followRedirect` and `redirect` from a `const` options object passed by name, such as `axios.request(options)`, when nothing else can change that object.
- `open-redirect` and `ssrf-request-url` accept a parsed host (`new URL(value).hostname`, `.host` or `.origin`) checked against a fixed allowlist with an early return or throw before the original value is used. The allowlist can be a `Set` or array of literals, a literal comparison or an anchored regex listing whole host names.
