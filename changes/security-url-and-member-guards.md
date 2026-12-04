---
section: Fixed
---

- `ssrf-request-url` and `open-redirect` now recognise host-allowlist guards on parsed `URL` objects when the sink receives `url.href`, `url.toString()`, `String(url)`, or `` `${url}` ``, and no longer treat a zero-argument `url.toString()` log call as an escape.
- Taint guards (`includes`, `has`, regex `.test`, literal equality, and type guards) now apply to stable member expressions such as `req.query.dir` and `req.body.theme` in addition to local identifier bindings.
