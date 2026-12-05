---
section: Added
---

- Maintainability rule `tsconfig-strict-disabled` now also reports a config that turns strict mode on but sets `strictFunctionTypes`, `strictBindCallApply`, `noImplicitThis`, `useUnknownInCatchVariables` or `strictBuiltinIteratorReturn` back to `false`, in the config or in a relative base it extends. It follows relative `extends` chains up to the repository root and counts TypeScript 6.0's strict default.
- `tsconfig-strict-disabled` now reports a config that never sets `strict` when the project's installed or declared TypeScript is older than 6.0, where `strict` defaults to off. It stays quiet when the version is unknown, when a package `extends` might set `strict`, and for solution configs and shared bases. A plain `tsconfig.json` without `include` or `files` counts as compiling its folder, and a base that only test configs extend is still reported. A config that another config extends but that selects its own files with `include` or `files` is reported once, and the configs extending it are not. A workspace package scanned alone takes the TypeScript version from the repository root.
- `tsconfig-strict-disabled` messages now name only the checks a config leaves off, so a `"strict": false` config that keeps `strictNullChecks` on no longer reads as allowing null values. The rule page explains what each strict flag catches.
