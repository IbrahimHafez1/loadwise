---
section: Fixed
---

`http-call-without-timeout` recognizes Axios default-import aliases and static bracket methods. Options such as `timeout: 0` and `signal: undefined` no longer satisfy the rule. When an existing limit can be safely replaced, the fix updates its value in place.
