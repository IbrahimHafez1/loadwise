---
id: test-cleanup-after-await
title: test-cleanup-after-await
description: "A test waits before cleaning up a local resource, so a rejection can leave it running."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

An async test acquires a local child process, HTTP listener, worker, file watcher, or interval and cleans it up after an `await`. A rejected promise can skip cleanup and leave the resource running, which can hang the test runner.

The rule runs in recognized test and end-to-end files. It accounts for cleanup in a `finally` block that protects the wait and cleanup hooks registered before the wait. It leaves the resource alone when ownership passes to another function.

## How to review or fix

Register a cleanup hook immediately after creating the resource, or wrap the work in `try` and put cleanup in `finally`. For example, in a Node.js test:

```ts
test('starts the worker', async (t) => {
  const child = spawn('node', ['worker.js']);
  t.after(() => {
    child.kill();
  });
  await once(child.stdout, 'data');
});
```

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "test-cleanup-after-await": "off" }
}
```
