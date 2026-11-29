---
section: Fixed
---

Security rule `tls-verification-disabled` no longer reports a setting in a spread object literal that the enclosing object replaces with a known boolean or no value, such as `{ ...{ rejectUnauthorized: false }, rejectUnauthorized: true }`.
