---
id: prototype-pollution
title: prototype-pollution
description: "Request data can supply keys to a write or merge that can modify an object prototype."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

A request-controlled key is written through a nested path, or the whole request goes to lodash `merge`, `defaultsDeep`, a path `set` or an unguarded local deep merge.

A key guard keeps a write quiet when it excludes `__proto__`, `constructor` and `prototype` on the path to the write. The guard can test an array literal (`['__proto__', 'constructor', 'prototype'].includes(key)`) or call `BLOCKED.has(key)`, where `BLOCKED` is a `const` declared as `new Set([...])` with string literals that list all three keys. The set must not be exported, and every other reference to it in the file must be a `.has()` call or a `.size` read. A set declared with `let` or missing one of the keys, an alias, a computed call such as `BLOCKED['delete'](...)`, or passing the set to a function keeps the write reported.

In a recursive merge, `target[key] = target[key] ?? {}` (also with `||` or an empty array) stores back the value it read and is not reported. The recursive merge call and the leaf write are still reported.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "prototype-pollution": "off" }
}
```
