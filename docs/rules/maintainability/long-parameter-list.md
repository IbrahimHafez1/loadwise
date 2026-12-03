---
id: long-parameter-list
title: long-parameter-list
description: "A function takes more than 5 positional parameters."
checker: maintainability
group: "What gets checked"
impact: low
fixable: inline
---

## What it flags

A function with a body takes more than 5 positional parameters. A destructured object counts as one. Constructors with decorators or parameter properties (dependency injection lists) and parameters with decorators (`@Body()`, `@Param()`) are not counted.

## How to review or fix

Override with `limits.longParameterCount`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "long-parameter-list": "off" }
}
```

This rule also checks Python functions, Go functions and methods, Java and C# methods, and free functions and inherent methods in Rust. Grouped Go parameter names each count once. A Rust destructuring pattern occupies one argument slot, and Rust `self`, Go receiver declarations, and Java receiver parameters are excluded. The polyglot check skips Python class methods with an ambiguous receiver, Java and C# constructors, declarations without bodies, explicit interface or trait implementations where visible, and generated signatures. Polyglot findings are report-only.

An object with a `level` and `options` sets the rule's threshold. It takes a `maxParams` option, a positive integer. The rule then reports a function with more than `maxParams` counted parameters. Without the option, the limit comes from the maintainability policy's `limits.longParameterCount`, or 5 when the policy does not set it.

```json
{
  "rules": {
    "long-parameter-list": { "level": "warn", "options": { "maxParams": 7 } }
  }
}
```

`level` is required: `"warn"` reports findings without changing the exit code. An `overrides` entry can set different options for the files it matches, and its options win over the top-level ones.
