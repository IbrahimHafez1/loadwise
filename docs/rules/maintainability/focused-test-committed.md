---
id: focused-test-committed
title: focused-test-committed
description: "A committed .only, fit or fdescribe makes the test runner skip every other test."
checker: maintainability
group: "What gets checked"
impact: medium
fixable: manual
---

## What it flags

`.only` on `describe`, `it`, `test` or `suite`, including `test.describe.only` and `.only.each`. The rule also catches `test('name', { only: true }, fn)` and Jasmine's `fit` and `fdescribe`. Focused tests can hide failures by leaving other tests out of a run. The rule checks test files and skips fixtures, docs, examples and vendored code.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "focused-test-committed": "off" }
}
```
