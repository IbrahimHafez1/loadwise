---
id: numeric-array-default-sort
title: numeric-array-default-sort
description: "An array of numbers is sorted without a comparator."
checker: performance
group: "Async work and sorting"
impact: medium
fixable: manual
---

## What it flags

Calling `sort()` or `toSorted()` on a numeric array without a comparator orders its numbers as strings. For example, `10` sorts before `2`. The finding appears with `--include-contextual`.

This rule reports a correctness bug, not a slow path. It lives in the performance checker because it shares that checker's sort analysis, so you select, configure and baseline it with the other performance rules.

## How to review or fix

Confirm the intended order before choosing a comparator. Consider how to order `NaN` if it can appear. Numeric typed arrays use a numeric default order.
