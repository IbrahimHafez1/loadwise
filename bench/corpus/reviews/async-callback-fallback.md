# Issue #459 callback rejection evidence

The replay used the two labeled false-positive examples in the original corpus and one labeled positive control. The exact pinned source blobs were verified against the earlier corpus audit. Both TypeScript engines produced the same result for each file. The replay is file-scoped and does not claim whole-project coverage.

| Pinned example                                    | Main `c1eb1ae8` | #997 `7307d619` |
| ------------------------------------------------- | --------------- | --------------- |
| Hoppscotch `whats-new.ts:40`                      | Default         | Contextual      |
| Hoppscotch backend `main.ts:120` positive control | Default         | Default         |
| Outline `HealthMonitor.ts:67`                     | Default         | Default         |

The pinned Hoppscotch helper returned its documented `undefined` fallback when the fetch stub rejected or JSON parsing failed. It returned the notes for a successful response. #997 already removes the default finding while retaining its contextual finding for the untyped parsed field. [Pinned Hoppscotch source](https://github.com/hoppscotch/hoppscotch/blob/55908a76a1d0555c9bbb5d74244c14173df95b06/packages/hoppscotch-common/src/composables/whats-new.ts#L57).

The pinned Outline check resolved `undefined` for a healthy result and returned unhealthy data for an ordinary rejected Redis error and the original timeout implementation. Its catch evaluates the imported `toError` conversion and reads the queue name outside the guarded operation. A rejection value with no string conversion made the original helper reject, and a queue name accessor that threw also escaped. These are controls on the original helper bodies with local dependencies substituted. They do not establish that the production Redis or Bull implementations supply either exceptional value. [Pinned Outline check](https://github.com/outline/outline/blob/ee3c88bc14a6f1bf91ce5230272d0b6d5062db89/server/queues/HealthMonitor.ts#L99), [pinned error conversion](https://github.com/outline/outline/blob/ee3c88bc14a6f1bf91ce5230272d0b6d5062db89/shared/utils/error.ts#L7).

The default Outline warning stays visible because a catch and a declared return type alone cannot show that the fallback will resolve for every failure. The focused regression in #997 pairs a contained helper with helpers that permit rejection to escape. Aggregate corpus scores and labels retain their existing scope.
