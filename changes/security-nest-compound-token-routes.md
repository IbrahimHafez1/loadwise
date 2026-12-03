---
section: Fixed
---

`auth-route-without-rate-limit` no longer treats a NestJS handler on a compound token segment such as `queue-token` or `csrf-token` as a credential endpoint when the handler takes no input. `/token`, `/auth/token`, `/oauth/token` and compound token routes that accept a body or other argument are still reported.
