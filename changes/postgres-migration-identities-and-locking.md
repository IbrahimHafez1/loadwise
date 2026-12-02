---
section: Fixed
---

- Keep PostgreSQL migration relation identities distinct across schemas when checking destructive and locking operations.
- Withhold invalid concurrent-drop SQL for multi-index and `CASCADE` drops while still reporting the lock.
- Check the effective PostgreSQL `lock_timeout` at locking statements, including resets and transaction-local settings.
