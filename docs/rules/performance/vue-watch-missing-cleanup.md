---
id: vue-watch-missing-cleanup
title: vue-watch-missing-cleanup
description: "onMounted registers a global listener, timer or observer with no unmount cleanup."
checker: performance
group: "Source checks"
impact: medium
fixable: manual
---

## What it flags

onMounted registers a global listener, timer or observer with no unmount cleanup.

An empty unmount callback leaves the resource running. Register the resource release with `onUnmounted()`, `onBeforeUnmount()`, or `onScopeDispose()`.

The Options API counts too: `defineComponent({ mounted() { ... } })` is flagged when no `beforeUnmount`, `unmounted`, `beforeDestroy` or `destroyed` hook may release what `mounted` starts. A teardown hook counts as releasing a resource when it calls that resource's release (such as `clearInterval` for a timer), calls a helper whose effect is unknown, or is a function the rule cannot read. A hook that only releases other kinds of resource, or calls nothing, does not count. A spread the rule cannot read, or one that replaces `mounted`, keeps the component quiet. A resource the mounted hook releases itself, such as `clearInterval(timer)` on its own timer, is not flagged.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "vue-watch-missing-cleanup": "off" }
}
```
