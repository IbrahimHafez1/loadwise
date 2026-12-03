---
id: python-mutated-mutable-default
title: python-mutated-mutable-default
description: "A function directly mutates an object shared as a default argument between calls."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

A default list, dictionary or set is allocated when Python defines the function. A direct mutation in the function body updates the same object for later calls that omit the argument. Use per-call initialization where appropriate. Review whether shared caching is intentional and preserve distinct behavior for an explicit None argument.
