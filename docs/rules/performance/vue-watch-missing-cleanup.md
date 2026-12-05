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

The Options API counts too: `defineComponent({ mounted() { ... } })` is flagged when the component has no non-empty `beforeUnmount`, `unmounted`, `beforeDestroy` or `destroyed` hook. A resource the mounted hook releases itself, such as `clearInterval(timer)` on its own timer, is not flagged.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "vue-watch-missing-cleanup": "off" }
}
```
