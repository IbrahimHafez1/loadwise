---
section: Fixed
---

- Warn again about PostgreSQL migration changes to a table whose `TRUNCATE` was undone by `ROLLBACK TO SAVEPOINT`.
- Stop trusting recorded PostgreSQL column types and `NOT NULL` checks after the same table is changed with or without its schema name.
