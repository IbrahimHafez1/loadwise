---
section: Fixed
---

Security rules `path-traversal` and `ssrf-request-url` now recognize path-safe literal allowlist ternaries and `URL` instances whose protocol and host/hostname+port are unconditionally rewritten to non-tainted values before the request.
