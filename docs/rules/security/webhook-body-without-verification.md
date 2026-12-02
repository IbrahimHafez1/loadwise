---
id: webhook-body-without-verification
title: webhook-body-without-verification
description: "A Stripe webhook writes raw request-body data before visible signature verification."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

Reports an Express POST handler that reads the Stripe signature header and writes data from the request body through a recognized Prisma client. The rule requires a visible route and leaves unresolved middleware, including project-specific verification, unclassified. Routes with a generic webhook name alone stay quiet.

Verify the raw request with Stripe's SDK and use the verified event for the write. Check custom verification at a parent router or gateway before changing the handler. The finding is contextual and has no automatic key or signature edit. [Stripe signature verification](https://docs.stripe.com/webhooks/signature)

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{ "rules": { "webhook-body-without-verification": "off" } }
```
