---
section: Fixed
---

- `ssrf-redirect-bypass` reads `maxRedirects`, `followRedirect` and `redirect` from a `const` options object passed by name, such as `axios.request(options)`, when nothing else can change that object.
- `open-redirect` and `ssrf-request-url` accept a parsed host (`new URL(value).hostname`, `.host` or `.origin`) checked against a fixed allowlist with an early return or throw before the original value is used. The allowlist can be a `Set` or array of literals, a literal comparison or an anchored regex listing whole host names.
- Allowlist guards on `String(value)` now protect the value when the checker proves it is already a string, such as the result of a `.filter(...).join(' ')` chain or a local helper returning `String(input)`. A type assertion such as `as string` is not proof.
- Injection rules judge an anchored single-class pattern (`/^[a-zA-Z0-9_.%]+$/`) against the syntax of the sink it protects, in `.test()` guards and in zod `regex` and joi `pattern` schemas. A class without shell metacharacters, quotes or whitespace protects a command; a class without `*`, `(`, `)`, `\` or NUL protects an LDAP filter. Other sinks keep the stricter closed-alphabet check.
- An anchored allowlist pattern that admits `*`, `(` or `)`, such as `/^[a-z*()]+$/`, no longer silences `ldap-filter-injection` or `command-injection`, and one that admits `(`, `)` or a backtick no longer silences `code-injection`. This applies to `.test()` guards, zod and joi patterns and class-validator `@Matches`. SQL identifier checks are unchanged.
