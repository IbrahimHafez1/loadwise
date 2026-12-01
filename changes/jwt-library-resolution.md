---
section: Fixed
---

Restrict `jwt-weak-secret-literal` to calls resolved to supported JWT libraries (`jsonwebtoken`, `jose`, `@nestjs/jwt`, `hono/jwt`) so unrelated local `verify` or `sign` helpers stay quiet.
NestJS `JwtService` calls are checked only through `options.secret`, so a string payload is not treated as the signing key.
