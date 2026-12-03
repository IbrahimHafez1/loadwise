# Per-item repository read replay

Focused TypeScript analysis used pinned source files and enough of each repository's module graph to resolve the helper. Generated Prisma client declarations and installed Mongoose types were absent from the replay. Source was analyzed without running it.

| Repository and pinned revision                     | Reviewed site                               | Default findings before | Default findings after |
| -------------------------------------------------- | ------------------------------------------- | ----------------------: | ---------------------: |
| Cal.com `ae027bb70e694e2d2c44569f398d6cbcee0389b1` | `output-team-event-types.service.ts:178:49` |                       0 |                      1 |
| Novu `ced3a4569dde75c77d238f0b736ecdb83156cbef`    | `get-topic-subscriptions.usecase.ts:52:60`  |                       1 |                      1 |

Cal.com's related location points to `users.repository.ts:50:36`. Its imported Prisma client module forwards the generated client, and the pinned Prisma schema declares the `User` model. Novu already resolved the inherited read to `base-repository.ts:242:45` when its actual repository sources were available. The focused controls retain quiet results for a single batch read outside the loop, an in-memory lookup, an unknown model, a lookalike client, and an unconsumed query.

These are two targeted replays. The other historical labels and the saved corpus score were outside this change.
