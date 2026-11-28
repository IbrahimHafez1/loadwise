---
section: Fixed
---

- Security rule `client-env-secret-exposed` no longer reports `process.env.NEXT_PUBLIC_*` reads through a local `process` variable or parameter, which the build does not inline. A `declare const process` or `declare global` type for the real global is still reported.
- Security rule `jsx-javascript-url` reads bracket access like dot access: it reports `location['hash'].slice(1)`, `window['location'].hash['slice'](1)`, `params['get']('next')` from `useSearchParams` and `router['query']` from next/router, and keeps `location['hash']`, `window['location']['href']`, `new URL(x)['origin']` and a `new URL(x)['protocol']` check clean.
