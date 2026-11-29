---
section: Fixed
---

`vm-sandbox-escape` recognizes VM module aliases and static bracket access, avoids findings on precompiled `Script` instance calls and calls immediately following a direct replacement of a mutable VM member in the same block, and marks dynamic code whose source cannot be traced for contextual review.
