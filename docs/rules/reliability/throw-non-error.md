---
id: throw-non-error
title: throw-non-error
description: "A string, number or object literal is thrown instead of an Error, so there is no stack trace."
checker: reliability
group: "Source rules"
impact: medium
fixable: inline
---

## What it flags

`throw` of a string, template, number, object literal, array, boolean, `null` or global `undefined` gives no stack trace and fails `instanceof Error` checks in callers. Throw an `Error` or a subclass. Thrown variables and call results are not judged.

A parser can use a private sentinel when the nearest catch consumes the thrown value and returns a fallback. A catch that passes the value on or rethrows it keeps the diagnostic.

## How to review or fix

Select a string literal finding individually to preview wrapping it in a built-in `Error`. Catch handlers then receive an object. Review any equality or type checks that depend on the original string.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "throw-non-error": "off" }
}
```
