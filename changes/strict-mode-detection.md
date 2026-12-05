---
section: Added
---

- Maintainability rule `tsconfig-strict-disabled` now also reports a config that turns strict mode on but sets `strictFunctionTypes`, `strictBindCallApply`, `noImplicitThis`, `useUnknownInCatchVariables` or `strictBuiltinIteratorReturn` back to `false`. It follows relative `extends` chains and counts TypeScript 6.0's strict default.
- `tsconfig-strict-disabled` now reports a config that never sets `strict` when the project's installed or declared TypeScript is older than 6.0, where `strict` defaults to off. It stays quiet when the version is unknown, when a package `extends` might set `strict`, and for solution configs and shared bases. A config that another config extends but that selects its own files with `include` or `files` is reported once, and the configs extending it are not. A workspace package scanned alone takes the TypeScript version from the repository root.
- A `"strict": false` config that keeps `strictNullChecks` and `noImplicitAny` on now gets a message naming the checks that stay off, and the rule page explains what each strict flag catches.
