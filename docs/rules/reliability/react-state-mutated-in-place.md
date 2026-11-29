---
id: react-state-mutated-in-place
title: react-state-mutated-in-place
description: "A useState value is mutated in place and passed to its own setter, so React sees the same reference and skips the re-render."
checker: reliability
group: "Source rules"
impact: high
fixable: manual
---

## What it flags

A `useState` value is changed in place (`push`, `splice`, `sort`, `reverse`, an assignment to a property or index) and then passed to its own setter. React compares by reference, so the re-render is skipped. The change is also seen through type and non-null assertions and bracket calls with a literal method name, such as `items!['push'](item)`.

The rule prefers silence when it cannot tell what ran:

- A name assigned in code that may not run (one arm of `if` or `?:`, a loop, `case`, `try`, callback or the right side of `&&`, `||` or `??`) is not treated as the state value afterwards, unless both arms of an `if` or `?:` leave it referring to the same value.
- A name overwritten by destructuring, a loop head or a compound assignment such as `||=`, or assigned inside a helper that is then called, is not treated as the state value afterwards.
- A mutation in one `case` reaches the next only when the first can fall through to it.
- A mutation inside a callback counts toward a later setter call only for built-in iteration methods such as `forEach` and `map` on typed receivers or on untyped state initialized with an array literal, and React's `startTransition`, `flushSync` and `unstable_batchedUpdates`. Other callbacks, including `async` ones, generators, library helpers and methods on untyped values, may run later. A callback that both mutates and calls the setter is still reported.
- A `let` or `var` setter that is reassigned is skipped unless every reassignment is a later statement in a block that is running the setter call.

## How to review or fix

Set a copy instead.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "react-state-mutated-in-place": "off" }
}
```
