---
section: Added
---

Security rule `trust-boundary-violation` (CWE-501) flags request data stored without validation in application-wide state: Express `app.locals` (also through `req.app` or `res.app`, by assignment or `Object.assign`) and Koa `ctx.app.context`. Sessions and `res.locals` stay quiet. No fix: a human decides.
