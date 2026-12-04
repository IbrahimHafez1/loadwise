---
id: tsconfig-strict-disabled
title: tsconfig-strict-disabled
description: "A tsconfig turns off strict type checking."
checker: maintainability
group: "What gets checked"
impact: medium
fixable: manual
---

## What it flags

A `tsconfig*.json` with `"strict": false`, or with no `strict` while `compilerOptions` set `strictNullChecks` or `noImplicitAny` to `false`. Configs for tests (`tsconfig.test.json`, `tsconfig.spec.json`, files under test folders), templates, fixtures and examples are skipped.

The review-only preview compares TypeScript errors before and after changing an explicit `"strict": false` in the project's root `tsconfig.json`. It checks one compiler project and skips configs that use project references or are directly extended by a discovered `tsconfig*.json` or `jsconfig.json`. Check any other dependent projects separately before applying the edit. The preview typechecks the project twice, so it is built only when a fix is requested with `loadwise maint --fix`, `--fix --only <id>` or `loadwise fix`. An ordinary scan, including the JSON report and `loadwise check`, lists the finding without it.

Preview compilation reads files inside the project and permits the bundled TypeScript libraries. It omits the preview if those checks require external compiler inputs or exceed a combined budget of 1,024 input reads or 16 MiB. The maintainability finding is still reported.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "tsconfig-strict-disabled": "off" }
}
```
