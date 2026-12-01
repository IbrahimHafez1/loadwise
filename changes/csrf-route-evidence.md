---
section: Fixed
---

Cookie-auth CSRF findings use router and middleware bindings and retain uncertainty about external protection.
State-changing routes that feed request cookies into authentication-service operations receive default findings, including through a statically resolved request-forwarding wrapper.
