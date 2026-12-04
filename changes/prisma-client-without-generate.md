---
section: Changed
---

Without a generated Prisma client, performance checks now recognise a `PrismaClient` built from `import { PrismaClient } from '@prisma/client'` (`new PrismaClient()`, a type annotation, or a project module that re-exports the client), so the Prisma rules still run on a fresh clone, at reduced precision. When a `schema.prisma` exists, the delegate must match one of its models. A same-named object that no `@prisma/client` import builds is not treated as a client, and projects with a generated client get the same report as before.
