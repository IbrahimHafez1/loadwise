---
section: Fixed
---

Security rules `hardcoded-secret` and `secret-in-url-query` no longer report self-labelled test placeholders such as `ci-test-app-secrets-key-32-chars-min` (including env fallbacks), and report a `token` query parameter as a contextual link token when it is read beside an `expires`/`expiry`/`exp` query parameter or in a sign/download/upload handler or controller route.
