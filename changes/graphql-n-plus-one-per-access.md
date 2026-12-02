---
section: Fixed
---

Avoid suppressing unbatched database/HTTP calls in `graphql-n-plus-one-resolver` just because another relationship in the same resolver uses `DataLoader`, and ignore native `Array.find` / `select` calls with named predicate functions.
