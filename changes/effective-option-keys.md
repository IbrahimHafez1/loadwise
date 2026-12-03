---
section: Fixed
---

Transaction, payment idempotency and session-store checks only treat a spread as setting an option when its source statically provides that key. Falsy values now count as unset, so `{ session: null }`, `{ lock: false }` and `{ idempotencyKey: '' }` now report. The session-memory-store check now also reports an explicit express-session `MemoryStore`, and skips options that use `__proto__` or are referenced elsewhere (passed on, shorthand, exported).
