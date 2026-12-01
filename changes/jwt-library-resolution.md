---
section: Fixed
---

Restrict `jwt-weak-secret-literal` to calls resolved to supported JWT libraries (`jsonwebtoken`, `jose`, `@nestjs/jwt`, `hono/jwt`) so unrelated local `verify` or `sign` helpers stay quiet.
