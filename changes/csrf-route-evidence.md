---
section: Fixed
---

Cookie-auth CSRF findings use router and middleware bindings and retain uncertainty about external protection.
State-changing routes that feed request cookies into authentication-service operations receive default findings, including through a statically resolved request-forwarding wrapper.
Cookie-auth CSRF checks recognize array middleware, csrf-csrf, csrf-sync and Fastify addHook protection. Routers with no recognized mount carry a parent-app caveat, and non-literal mount paths add no cookie scope.
