---
section: Fixed
---

- `unguarded-boundary-access` no longer flags built-in prototype reads on present `package.json` primitives/arrays (such as `pkg.version.split('.')`, `pkg.name.length`, `pkg.keywords.includes(x)`) or poisons later manifest reads after non-mutating inspections like `Object.keys(pkg.scripts)`.
- `explicit-any` no longer reports `...args: any[]` in mixin constructor types (`new (...args: any[]) => T` and construct signatures), which TypeScript requires under TS2545.
