---
id: async-promise-executor
title: async-promise-executor
description: "The built-in Promise constructor is given an async executor."
checker: reliability
group: "Source rules"
impact: high
fixable: manual
---

## What it flags

`new Promise(async (resolve) => ...)` starts an async executor. The constructor ignores its returned promise, so a rejected awaited operation can leave the outer promise pending if the executor fails to call `reject`.

## How to review or fix

Return the async operation directly when its promise represents the intended result. For a callback-based API that still needs an executor, keep the executor synchronous and explicitly settle the outer promise on both success and failure.
