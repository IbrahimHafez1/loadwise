---
id: floating-promise
title: floating-promise
description: "A promise-returning call is neither awaited, returned nor handled, so its failure goes unseen."
checker: reliability
group: "Source rules"
impact: high
fixable: inline
---

## What it flags

A promise-returning call is a bare statement in an async function or request handler, or `array.forEach(async ...)` runs awaits nobody waits for. Returning, awaiting, using `void`, or attaching a rejection callback suppresses the bare-call warning. Omitted or nullish callbacks do not handle rejections.

A non-async arrow or function callback passed to `forEach` counts as part of the function that calls `forEach`, so `emails.forEach((email) => { sendWelcomeEmail(email); })` inside an async function or request handler is reported. `forEach` is matched by name, and only the standard array method or an untyped call is followed. A `forEach` declared in project or package code may store the callback for later and is not followed, and neither is a generator callback, which `forEach` never runs.

## How to review or fix

Inside an async callback given to `.on`, `.once`, `.addListener`, `.addEventListener`, `.prependListener` or `.prependOnceListener`, no `await` fix is offered: the emitter ignores the callback's promise, so awaiting would still leave the rejection unhandled. Attach `.catch(handler)` to the call instead.

Test files and helpers listed under `fireAndForget` in the policy are skipped.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "floating-promise": "off" }
}
```
