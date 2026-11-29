---
section: Fixed
---

The `unused-local-variable` fix now needs review before it removes a declaration with a type annotation and a non-literal initializer, such as `const check: Expected = value;` in a type test. The annotation can be a compile-time assignability check, so `fix --yes` no longer deletes it silently. Annotated literals and declarations without an annotation are removed as before.
