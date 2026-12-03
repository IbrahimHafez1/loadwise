---
section: Fixed
---

Security rule `hardcoded-secret` no longer reports self-labelled test placeholders such as `ci-test-file-signing-secret-32-chars-min` (including env fallbacks). Security rule `secret-in-url-query` reports a `token` query parameter with the contextual link-token reason when the handler also reads an `expires`, `expiry` or `exp` query parameter, as presigned URLs do.
