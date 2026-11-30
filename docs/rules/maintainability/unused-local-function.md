---
id: unused-local-function
title: unused-local-function
description: "A private function declaration has no references."
checker: maintainability
group: "What gets checked"
impact: low
fixable: inline
---

## What it flags

The rule finds named function declarations in module scope or directly inside a function body when their name appears only at the declaration. Exports, script globals, overloads, recursive functions, functions referenced by JSX or JSDoc, and ambiguous same-name references are left alone. A name starting with an underscore marks an intentionally retained declaration.

The fix removes standalone declarations and retains a separator where needed to preserve automatic semicolon insertion and directive behavior. The fix leaves declarations with attached comments for manual editing. Removing a function that contains `import.meta` requires a manual edit when the file lacks a side-effect import or a standalone export statement that stays in the file. An edit requires review if the function contains JSX or may be keeping a TypeScript import from being elided.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "unused-local-function": "off" }
}
```
