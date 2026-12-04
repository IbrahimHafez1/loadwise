---
section: Fixed
---

Reliability rule `async-promise-executor` no longer flags an async executor whose whole body is one `try` whose `catch` calls the executor's `reject` parameter on every path, because every failure already settles the outer promise.
