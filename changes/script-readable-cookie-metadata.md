---
section: Fixed
---

Fix `sec/cookie-missing-security-flags` to recognize intentionally script-readable noncredential JSON metadata cookies with explicit `httpOnly: false` while keeping `secure` and `sameSite` checks independent (#467).
