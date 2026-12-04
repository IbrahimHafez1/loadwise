---
id: double-type-assertion
title: double-type-assertion
description: "A value is cast through unknown or any to a second type, bypassing the type checker."
checker: maintainability
group: "What gets checked"
impact: low
fixable: manual
---

## What it flags

`value as unknown as T` and `value as any as T`, which turn off the type checker for that value. Declaration files, fixtures, docs, examples, generated and vendored code are skipped. A cast whose target type refers to a type parameter of an enclosing function, method, class or interface, such as `as unknown as Partial<Row>` inside a generic over `Row`, is also skipped, because TypeScript cannot relate a value to an unresolved type parameter. A cast to a bare type parameter with an `extends` constraint, such as `item as unknown as T` inside a generic over `T extends MenuItem`, still reports: a plain `item as T` is checked against the constraint, and the double cast skips that check. It stays quiet when the value's own type is generic in the same file, such as another type parameter, because TypeScript rejects a direct cast between two type parameters.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "double-type-assertion": "off" }
}
```
