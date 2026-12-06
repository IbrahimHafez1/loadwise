---
section: Fixed
---

Reliability rules `error-logged-without-stack` and `throw-non-error` now recognize non-zero `process.exitCode` failure exits and cloned error objects that spread an error while preserving a non-nullish `stack` property.
