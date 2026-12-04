---
section: Fixed
---

- The source checkers no longer stop at a monorepo root's own `tsconfig.json` or `jsconfig.json` when that config leaves workspace packages out, such as a root `jsconfig.json` that excludes `packages`. Each workspace package the root config does not list is now checked beside it, with its own config or the standalone defaults. A root config that lists its packages or uses project references is scanned as before, and `--watch` still follows the single root config.
- `regex-catastrophic-backtracking` no longer reports a bounded repeat closed by a fixed character inside a loop whose turns start with a character nothing else in the loop matches, such as the domain labels of `[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*`. That pattern runs in linear time.
- `async-callback-unhandled-rejection` no longer reports a handler registered with `on(predicate, handler)`, such as a traversal visitor that awaits it. An event name is a string or symbol, never a function.
- `json-stringify-in-loop` treats a throw out of a synchronous array callback like a throw out of a `for` loop: it ends the iteration, so the serialization runs once. A throw in an async callback still counts per item.
- `promise-return-escapes-catch` no longer reports `return Promise.resolve()` or a `Promise.resolve` of a literal, which is already fulfilled.
- `node-event-listener-leak` accepts `removeAllListeners` as listener cleanup, as it already accepted `off` and `removeListener`.
- `unguarded-boundary-access` accepts `_.has(input, 'key')`, `hasIn` and `Object.hasOwn` as key checks, the same as `'key' in input`.
- `jwt-decode-for-auth` treats `decoded.payload.exp` and a presence check of `decoded.payload` on a `{ complete: true }` decode as the housekeeping reads they are, the same as `decoded.exp` and `if (decoded)`.
