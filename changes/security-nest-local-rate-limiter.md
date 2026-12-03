---
section: Fixed
---

`auth-route-without-rate-limit` no longer reports NestJS auth routes when a project-local limiter is applied with `app.use(...)` to the Nest application in a bootstrap, even when no limiter package is imported. A limiter applied to a different app or router still leaves the finding.
