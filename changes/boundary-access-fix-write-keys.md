---
section: Fixed
---

- The `unguarded-boundary-access` fix is no longer offered when the input supplies the key or target of a write, such as `this._prefs[parsed.params[0]] = parsed.params[1]` or `delete store[req.body.params[0]]`. Optional chaining there turned the crash into a write under the key `"undefined"`.
- The fix adds optional chaining to every read of the same value in the statement in one change, so `use(req.body.params[0], req.body.params[1])` is fixed in one run and a second run changes nothing.
