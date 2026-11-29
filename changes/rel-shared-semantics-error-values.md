---
section: Fixed
---

- Reliability rule `error-rethrown-without-cause` no longer reports a local class or parameter that reuses a built-in error name (`class Error`, a `TypeError` parameter) or a local `window` holding `Error`, reports `new globalThis['Error'](...)`, accepts a quoted or computed `cause` key (`{ 'cause': previous }`), and no longer treats a callback parameter, nested catch or object key that reuses the caught error's name as a use of the caught error.
- Reliability rule `error-logged-without-stack` reports a catch block whose callbacks reuse the caught error's name for another value, reads `err['message']` as a message-only log, counts `process['exit'](1)`, `(process).exit(1)`, `process?.exit(1)` and an imported `process` module as ending the program, and no longer counts `exit()` on a local variable named `process`.
