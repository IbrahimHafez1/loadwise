---
section: Fixed
---

JavaScript files that run as valid code are no longer skipped as unparsable, so a checker no longer lists them in `skippedFiles` or exits 2 because of them. This covers legacy octal forms such as `'\033'`, `0777` and `08` in a sloppy-mode script (a `.cjs` file, or a `.js` file without `import`, `export` or `'use strict'` outside a `"type": "module"` package), and a type the native engine cannot read inside a JSDoc comment, such as the Closure-style `@typedef {function(): Promise<object>}`. The same forms in an ES module, a class or strict code are still reported.
