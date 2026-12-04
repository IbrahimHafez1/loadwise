---
section: Added
---

The migration checker recognizes SQLite projects and flags destructive drops and renames. It accounts for transactional table rebuilds and rollbacks, reports the column-list rebuilds that Prisma and drizzle-kit generate as contextual, reads index, view, trigger, pragma and `VACUUM` statements as safe, and reports other unsupported statements for review. The Postgres and MySQL fixes are not offered for SQLite findings.
