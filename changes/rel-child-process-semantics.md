---
section: Fixed
---

- Reliability rule `child-process-without-error-listener` finds `child_process` calls through `require('child_process').spawn(...)`, bracket members such as `cp['spawn']`, and `const` aliases such as `const run = cp.spawn` or `const { spawn } = cp`; a local function named `require` is not taken for Node's. Bracket uses of the child (`child['kill']()`, `spawn(...)['unref']()`) and parenthesized event names (`child.on(('close'), ...)`) are read like their plain forms, and a parenthesized or bracket `exec` callback counts as a callback.
