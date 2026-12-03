# Collection bound replay

The collection rules distinguish a proven short workload from an unknown growing input. The membership and reducer suites compare bounded and unbounded inputs. The loop-copy fixture pairs an immediately seeded literal accumulator and a fixed literal iteration list with an unknown input, seed, spread, repeated copy, call, and extra loop statement. Both TypeScript engines agree on the rule location and contextual status in the direct CLI control.

## Pinned results

The exact source blobs and the Medusa supporting type were verified before file-scoped replay. Each pinned site retains one default finding.

| Source pin            | Rule and location                                     | Reason the default finding remains                                                 |
| --------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Medusa `f3c5aa7d`     | `array-repeated-membership`, field validator line 48  | The restriction list accepts arbitrary strings and the paths are split at runtime. |
| Directus `db8d476e`   | `reduce-copy-accumulator`, metadata service line 37   | The caller passes `query.meta` without enforcing a two-field runtime limit.        |
| Hoppscotch `55908a76` | `loop-copy-accumulator`, team search service line 705 | The parent chain has no local runtime depth bound.                                 |

The reducer change in #1054 removes a downgrade based solely on names such as `filters` or `options`. The accumulator-copy proof requires a fresh short seed, literal iteration items, and one bounded copy in the loop body. Broader corpus scores retain their existing scope.
