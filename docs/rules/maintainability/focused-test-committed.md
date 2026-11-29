---
id: focused-test-committed
title: focused-test-committed
description: "A committed .only, only: true, fit or fdescribe can make the test runner skip other tests."
checker: maintainability
group: "What gets checked"
impact: medium
fixable: manual
---

## What it flags

`.only` on `describe`, `it`, `test` or `suite` (including chained and computed forms), an effective `only: true` in test options, and Jasmine `fit` and `fdescribe`, in a test file. These forms can make CI pass without running the whole suite. Fixtures, docs, examples and vendored code are skipped.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "focused-test-committed": "off" }
}
```
