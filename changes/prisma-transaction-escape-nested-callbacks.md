---
section: Fixed
---

`prisma-transaction-client-escape` now reports the outer Prisma client used inside callbacks that run during the transaction: standard array or collection iteration callbacks such as `items.map(...)` passed to `Promise.all`, and immediately invoked functions. Functions that are only stored or returned, and lazy queries that are never awaited, are still not reported.
