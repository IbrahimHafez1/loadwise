---
section: Fixed
---

JWT verification previews use signing calls from jsonwebtoken with the same resolved key binding. Authentication code using decoded tokens now asks for manual review of the issuer, key and verification API.
