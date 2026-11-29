---
section: Fixed
---

- `jwt-verify-without-algorithms` recognizes callback overloads and reports literal options that leave algorithms unset.
- `insecure-random-for-secret` follows static bracket access and local const bindings of the built-in `Math.random` while ignoring shadowed `Math` bindings.
