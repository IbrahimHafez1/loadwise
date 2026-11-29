---
section: Fixed
---

Reliability rule `child-process-without-error-listener` no longer accepts an `error` listener that is only added later or never, for example inside a function that is not called, a `spawn` event handler or a `setTimeout` callback. Listeners added in the same tick still count: immediately invoked functions, Promise executors, array iteration callbacks, `Array.from` mappers and local helpers called there or passed to one of these. A helper chain too deep to trace is not reported.
