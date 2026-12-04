---
section: Added
---

Security rule `weak-hash` (CWE-328) flags a request credential (session token, `Authorization` header, API key) hashed with MD5 or SHA-1 through `crypto.createHash`, a stream piped into it, or `crypto.subtle.digest('SHA-1', ...)`. Checksums and cache keys of other data, passwords (left to `weak-password-hash`) and HMACs stay quiet. No fix: a human decides.
