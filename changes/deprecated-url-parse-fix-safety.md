---
section: Fixed
---

The `deprecated-node-api` fix for `url.parse()` no longer writes broken code. `require('node:url').parse(s)` became `new URL('node:url').parse(s)`, and inputs such as `req.url` or a variable became `new URL(...)` calls that throw on relative input or read a missing `query`. The fix now applies only when the callee resolves to the `url` module's `parse` (a named or aliased import, a destructured or assigned `require`, or an inline `require('url')`, whose whole callee is replaced), the single argument is a literal absolute URL, and the result is read through `href`, `protocol`, `host`, `hostname` or `pathname`. Every other call stays reported for a manual change.
