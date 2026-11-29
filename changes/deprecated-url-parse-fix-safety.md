---
section: Fixed
---

The `deprecated-node-api` fix for `url.parse()` now replaces the whole callee, including an inline `require('url')`. The reviewable rewrite requires an unshadowed global `URL`, a single simple HTTP(S) literal, and a read of `href`, `protocol`, `host`, `hostname` or `pathname` that keeps its value after normalization. For example, reading `host` on a URL with an explicit default port stays report-only because `new URL()` drops that port.
