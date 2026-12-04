---
section: Added
---

- Maintainability rule `explicit-any` flags an explicit `any` in TypeScript source, once per signature, member, variable or cast. Exported signatures, types and public class members are reported by default; local uses, generic instantiations and lint-disabled lines are contextual, and `extends` constraints and overload implementations are skipped. No fix: narrowing an `unknown` needs a human.
- Maintainability rule `unsafe-wide-type` flags the `Function`, `Object` and `{}` types, which accept almost any value, with the same default and contextual split. Idiomatic `string & {}`, `T | {}`, `T extends {}` and `Component<{}>` stay quiet.
- Reliability rule `unchecked-json-cast` flags `JSON.parse(text) as T`, `(await response.json()) as T` and `req.body as T` when the same function validates nothing with a schema or type guard. Request bodies are reported by default; parsed text and fetch responses are contextual.
