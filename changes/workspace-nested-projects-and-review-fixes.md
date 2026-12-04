---
section: Fixed
---

- A workspace package without a `tsconfig.json` or `jsconfig.json` of its own, split into `admin/` and `server/` folders that each have one, as Strapi plugins are, is now checked through those folders' configs instead of being noted and skipped. Strapi's `content-manager`, `upload`, `i18n` and nine other packages are now checked. A source under a nested config of any other folder is still noted and skipped.
- A monorepo root config checked beside the workspace packages it leaves out now reports only the files inside the project, as a single-project scan of that folder does, rather than files its `include` reaches outside it.
- JavaScript in a workspace package without a config is now checked when the root `tsconfig.json` has no `allowJs` and its `exclude` names that package. Before, neither the package scan nor the root config's left-out JavaScript sweep checked it.
- `node-event-listener-leak` accepts `removeAllListeners` as cleanup only when it clears the registration's own emitter, and the registered event when it names one.
- `unguarded-boundary-access` accepts `has` and `hasIn` as key checks only from lodash or underscore, plus `Object.hasOwn` and `Reflect.has`. Any other function named `has` no longer hides an unsafe access.
- `jwt-decode-for-auth` reports an unverified `exp` claim that an auth function returns or branches on, such as `return decoded.payload.exp > Date.now() / 1000`, unless the function also verifies the token. Elsewhere `exp` stays a housekeeping read.
- `promise-return-escapes-catch` keeps the `Promise.resolve(literal)` exemption to the global `Promise`, not a local binding of that name.
