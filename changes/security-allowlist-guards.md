---
section: Fixed
---

- `ssrf-redirect-bypass` reads `maxRedirects`, `followRedirect` and `redirect` from a `const` options object passed by name, such as `axios.request(options)`, when nothing else can change that object.
