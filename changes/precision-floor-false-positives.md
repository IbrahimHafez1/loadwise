---
section: Fixed
---

- `switch-not-exhaustive` no longer reports a function whose declared return type admits `undefined` or `void`, such as `MessageDescriptor | undefined`, or an unset variable that is only rendered as a JSX child. A `readonly` literal array imported from another module now narrows the members a private function's switch can receive, as a same-file array already did.
- `unguarded-boundary-access` accepts a guard on the value a `const` alias was read from (`if (res.data && res.data.me) { const user = res.data.me; user.uid }`). A write to one field of a verified `package.json` no longer withdraws proof for a different field.
- `ssrf-redirect-bypass` treats a redirect-like query field set from an imported constant or a template of fixed parts as fixed, and accepts `fetch` options such as `headers` and `body` that change neither the destination nor the redirect policy. Such query-only requests to a fixed origin are now reported at the contextual level.
