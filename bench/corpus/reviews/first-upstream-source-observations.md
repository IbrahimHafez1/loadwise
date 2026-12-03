# First reviewed upstream source observations

This sample examines three source rules that previously had no reviewed labels. Loadwise `16e97fa6` scanned 21 explicitly selected source files at the revisions in [the corpus manifest](../manifest.json), using the JavaScript engine. The paths below were selected for their interval lifetimes, headings or link text. The run used each sampled rule's default level and disabled other rules. It used local Git checkouts and did not execute project code or install project dependencies.

| Rule                             | True positives | False positives | Precision denominator | Known positives for recall | Sample status |
| -------------------------------- | -------------- | --------------- | --------------------- | -------------------------- | ------------- |
| `interval-not-cleared`           | 0              | 1               | 1                     | 0                          | Thin          |
| `a11y-heading-level-skipped`     | 0              | 0               | 0                     | 0                          | Unmeasured    |
| `a11y-link-text-not-descriptive` | 0              | 0               | 0                     | 0                          | Unmeasured    |

The denominators are for this sample. A clean file without an independently verified violation contributes no recall evidence. The aggregate [scorecard](../scorecard.md) and [saved scores](../scores.json) keep their existing scan scope.

## Interval ownership

**Documenso.** The warning at the [heartbeat timer](https://github.com/documenso/documenso/blob/80550e78b3e4852f87e9968e24b1984c427e4430/packages/lib/server-only/telemetry/telemetry-client.ts#L121) is a false positive for the reported per-call leak. The [server router](https://github.com/documenso/documenso/blob/80550e78b3e4852f87e9968e24b1984c427e4430/apps/remix/server/router.ts#L166) starts telemetry during setup. The [client's `start` method](https://github.com/documenso/documenso/blob/80550e78b3e4852f87e9968e24b1984c427e4430/packages/lib/server-only/telemetry/telemetry-client.ts#L46) sets a singleton before initialization, and [`stop` clears that instance's handle](https://github.com/documenso/documenso/blob/80550e78b3e4852f87e9968e24b1984c427e4430/packages/lib/server-only/telemetry/telemetry-client.ts#L79). The pinned application has no call to `TelemetryClient.stop()`, so this decision covers the startup owner's lifetime and the presence of a cleanup path. It does not establish graceful-shutdown coverage. The two selected AI endpoints produced no warning. Each clears its request-scoped interval on completion or failure.

**Outline.** The [React interval hook](https://github.com/outline/outline/blob/ee3c88bc14a6f1bf91ce5230272d0b6d5062db89/app/hooks/useInterval.ts#L25) returns a cleanup from its effect. The [update timer](https://github.com/outline/outline/blob/ee3c88bc14a6f1bf91ce5230272d0b6d5062db89/server/main.ts#L188) runs for the server lifetime and calls `unref()`. The [Redis health check](https://github.com/outline/outline/blob/ee3c88bc14a6f1bf91ce5230272d0b6d5062db89/server/storage/redis.ts#L157) clears its handle on connection end. The selected Outline files produced no warning.

## Markup observations

The selected files contained no reported skipped heading. They do not supply a verified rendered heading sequence with a skipped level.

Two distinct Novu settings surfaces offer a generic **Learn more** label for different destinations: [environment settings](https://github.com/novuhq/novu/blob/ced3a4569dde75c77d238f0b736ecdb83156cbef/apps/dashboard/src/components/environments/edit-environment-sheet.tsx#L78) and [email layouts](https://github.com/novuhq/novu/blob/ced3a4569dde75c77d238f0b736ecdb83156cbef/apps/dashboard/src/pages/new-layout-drawer.tsx#L137). Both pass the text to [a shared component](https://github.com/novuhq/novu/blob/ced3a4569dde75c77d238f0b736ecdb83156cbef/apps/dashboard/src/components/shared/external-link.tsx#L18). The site-level rule did not resolve the component's rendered accessible name. The selected [Documenso form](https://github.com/documenso/documenso/blob/80550e78b3e4852f87e9968e24b1984c427e4430/apps/remix/app/components/forms/subscription-claim-form.tsx#L280) uses translated custom links, and the [Outline presentation action](https://github.com/outline/outline/blob/ee3c88bc14a6f1bf91ce5230272d0b6d5062db89/app/scenes/Document/components/PresentationMode.tsx#L363) uses a translation call for its text. These unresolved component and translation cases leave the link rule unmeasured in this source sample.

## Reproduce the sample

Use the source-file form of `loadwise rel` or `loadwise a11y` with `--engine js --json` in the pinned checkout. To isolate the measurements, use `--loadwise-config` with every rule except the three sampled rules set to `off`.

- Documenso reliability: `packages/lib/server-only/telemetry/telemetry-client.ts`, `apps/remix/server/router.ts`, `apps/remix/server/api/ai/detect-fields.ts`, and `apps/remix/server/api/ai/detect-recipients.ts`.
- Outline reliability: `app/hooks/useInterval.ts`, `server/collaboration/AuthenticationExtension.ts`, `server/main.ts`, `server/queues/HealthMonitor.ts`, `server/queues/queue.ts`, `server/services/cron.ts`, `server/services/web.ts`, and `server/storage/redis.ts`.
- Documenso accessibility, under `apps/remix/app/components`: `forms/subscription-claim-form.tsx`, `general/admin-license-card.tsx`, and `general/organisations/organisation-quota-banner.tsx`.
- Outline accessibility: `app/scenes/Document/components/PresentationMode.tsx`.
- Novu accessibility, under `apps/dashboard/src`: `components/agents/mcps-sheet.tsx`, `components/environments/edit-environment-sheet.tsx`, `components/workflow-editor/test-workflow/test-workflow-instructions.tsx`, `pages/new-layout-drawer.tsx`, and `pages/new-workflow-drawer.tsx`.

The scanner reported reduced Prisma evidence in Documenso and unavailable ioredis declarations in Outline. Those notes concern other rules. No sampled source file was reported skipped. Database queries, plans and migrations are outside this source sample.

Independent controls exercise a dropped interval handle versus a cleanup closure, an `h1` followed by an `h3` versus consecutive headings, and a **Click here** link versus a destination-specific label. Each positive reported its expected rule, and all three paired negatives stayed quiet. The repository also keeps [interval behavior tests](../../../test/reliability/resource-leaks.test.ts) and the two [accessibility recall cases](../../recall/manifest.json). These fixtures do not enter the upstream denominators.
