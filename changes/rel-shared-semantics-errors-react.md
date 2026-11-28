---
section: Fixed
---

- Reliability rule `error-rethrown-without-cause` no longer reports a local class or parameter that reuses a built-in error name (`class Error`, a `TypeError` parameter) or a local `window` holding `Error`, reports `new globalThis['Error'](...)`, accepts a quoted or computed `cause` key (`{ 'cause': previous }`), and no longer treats a callback parameter, nested catch or object key that reuses the caught error's name as a use of the caught error.
- Reliability rule `error-logged-without-stack` reports a catch block whose callbacks reuse the caught error's name for another value, reads `err['message']` as a message-only log, counts `process['exit'](1)`, `(process).exit(1)`, `process?.exit(1)` and an imported `process` module as ending the program, and no longer counts `exit()` on a local variable named `process`.
- Reliability rule `throw-non-error` no longer reports `throw undefined` when `undefined` is a local binding.
- Reliability rules `react-state-mutated-in-place`, `react-effect-sets-state-every-render`, `react-async-effect-callback` and `next-server-env-in-client` see through type assertions and non-null assertions (`(items as number[]).push(x)`, `const alias = items!`, `(async () => {}) as EffectCallback`, `(typeof window as string) === 'undefined'`). `react-state-mutated-in-place` also reads bracket calls such as `items['push'](x)`, and the React rules resolve hooks taken from `require('react')` or destructured from a `react` namespace import with `const`.
