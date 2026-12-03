# Remaining service and repository loop replays

The seven historical misses were replayed with the pinned caller files and the available dependency slices. The caller blobs matched the corpus revisions. Novu was included because its current label also says missed, although the saved score already recorded a hit. The counts below apply to default `service-query-in-loop` findings at the labelled lines. No upstream code or database query was executed.

| Corpus project | Labelled site                        | Before | After |
| -------------- | ------------------------------------ | -----: | ----: |
| Cal.com        | team event type output :178          |      0 |     0 |
| Ghost          | link click repository :50            |      0 |     0 |
| Medusa         | order module service :1268           |      0 |     0 |
| Medusa         | product category repository :310     |      0 |     0 |
| NodeGoat       | allocations DAO :94                  |      0 |     0 |
| Novu           | get topic subscriptions :52          |      1 |     1 |
| Outline        | revoke user notifications task :95   |      0 |     1 |
| Payload        | hierarchy collection validation :262 |      0 |     0 |

The baseline excludes the separate Cal.com improvement. That candidate reports the pinned Cal.com site and preserves the Novu result, as recorded in the separate Cal.com and Novu replay.

Outline was replayed with its model exports, inherited classes, project aliases, and locked Sequelize 6.37.8 and sequelize-typescript 2.1.6 declarations. Both engines report :95:43 and point to the actual `scope.findOne` call in `Collection.ts:726:32`. A same-named in-memory overload and one bulk call outside the loop stay quiet in the focused control.

The Ghost constructor receives the member model through a CommonJS wiring module. NodeGoat's CommonJS helper body resolves, but its MongoDB collection comes from a database passed across the server callback and constructors. Both retain unresolved injection provenance in this replay. Medusa's order service receives a generated service behind a dependency interface, while its product-category example directly calls the MikroORM manager and belongs to direct ORM detection. Payload's local API wrapper resolves to source and reaches an adapter `findOne` through two project calls, but the runtime adapter remains abstract. These sites still need separate evidence for an executable database boundary before adding any detection. Full-project dependency graphs were outside the replay.
