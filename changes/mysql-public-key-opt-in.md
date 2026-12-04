---
section: Added
---

`perf db` takes `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=1` to pass `allowPublicKeyRetrieval: true` to mysql2, so MySQL users without TLS who connect with `DB_HOST`-style variables can log in on mysql2 3.26.0 and later. It is off by default, and a `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` failure now explains the choices: TLS (preferred), the variable, or `?allowPublicKeyRetrieval=true` on the URL, and that opting in exposes the password to a man-in-the-middle.
