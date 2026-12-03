---
section: Fixed
---

Transaction, payment idempotency and session-store checks only treat a spread as setting an option when its source statically provides that key. An explicit express-session MemoryStore still reports in-process storage.
