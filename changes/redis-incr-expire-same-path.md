---
section: Fixed
---

Require `incr` and `expire` calls in `redis-incr-then-expire` to be reachable on the same execution path, ignoring dormant closures and mutually exclusive branches.
