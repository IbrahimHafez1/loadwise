---
section: Fixed
---

- `vue-watch-missing-cleanup` reads the Options API hooks in effect: a later spread that replaces `mounted` or may supply a teardown hook keeps it quiet, a teardown hook passed by name is read through its declaration, and a teardown that only releases other kinds of resource no longer hides a leaked timer, listener, connection, observer or subscription.
- `next-server-fetch-waterfall` treats a `.then()` callback as dependent when it writes through a local alias of outer state or is a named function that writes outer state, and stops skipping a body read whose destructuring default has side effects.
- `react-state-mutated-in-place` no longer treats an element read through a possible getter, by unresolved index or by `.at()` and `.find()`, as part of the state, nor the state binding as unchanged after it is assigned one of its own elements.
- `dom-layout-thrashing` checks the statements of an async `forEach` callback before the first one that may `await` for layout reads mixed with DOM writes.
