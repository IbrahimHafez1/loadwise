# Rule scorecard

## Corpus coverage & legend

Manifest repositories: 17

| Checker | Scanned | Skipped / Not Scanned                           |
| ------- | ------: | ----------------------------------------------- |
| perf    |   16/17 | infisical                                       |
| rel     |    0/17 | all (checker not scanned in stored scores.json) |
| maint   |   17/17 | none                                            |
| sec     |   17/17 | none                                            |
| a11y    |    0/17 | all (checker not scanned in stored scores.json) |

- **TP / FP / Missed**: active true positives, active false positives, and known misses from the latest `bench/corpus/scores.json` scan, matching **Precision** (`TP / (TP + FP)`) and **Recall** (`TP / (TP + Missed)`).
- **Labels**: total hand-labelled examples in `bench/corpus/labels/*.json` (including historical FPs that have since been fixed).
- **Status**: `measured` (>= 10 labels), `thin` (1-9 labels), `unmeasured` (0 labels), `not-scanned` (checker did not run in `scores.json`).

## perf

97 rules: 12 measured, 27 thin, 58 unmeasured

| Rule                                 | Impact   |  TP |  FP | Missed | Labels | Precision | Recall | Fix | Status     |
| ------------------------------------ | -------- | --: | --: | -----: | -----: | --------: | -----: | --- | ---------- |
| angular-default-change-detection     | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| angular-ngfor-missing-trackby        | low      |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| angular-subscribe-without-cleanup    | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| count-then-page-serial               | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| db-duplicate-index                   | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| db-missing-index                     | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| db-seq-scan-heavy-table              | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| db-slow-query-plan                   | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| db-unindexed-foreign-key             | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| db-unused-index                      | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| dom-listener-without-cleanup         | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| drizzle-last-insert-id               | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| drizzle-query-in-loop                | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| express-missing-compression          | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| external-call-in-transaction         | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| graphql-n-plus-one-resolver          | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| guard-query-per-request              | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| heavy-media-in-request-handler       | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| json-stringify-in-loop               | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| known-reads-awaited-serially         | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| list-count-per-request               | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| llm-call-without-max-tokens          | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| mongo-collection-scan-observed       | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| mongoose-hydrate-for-to-object       | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| mongoose-missing-lean                | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| node-event-listener-leak             | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| notification-send-in-loop            | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| password-hash-pure-js                | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| pg-count-materialization             | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| pg-filter-materialization            | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| pg-first-materialization             | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| pg-query-in-loop                     | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| pg-top-k-materialization             | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| pg-unreleased-checkout               | critical |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| pool-created-per-request-or-item     | critical |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| prisma-count-materialization         | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| prisma-filter-materialization        | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| prisma-first-materialization         | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| prisma-top-k-materialization         | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| promise-combinator-serial-await      | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| queue-add-in-loop                    | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| react-component-defined-in-component | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| react-context-value-recreated        | low      |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| react-index-as-key                   | low      |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| react-inline-object-in-jsx-prop      | low      |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| react-missing-cleanup                | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| rebuild-lookup-in-loop               | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| redis-command-in-loop                | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| redis-keys-command                   | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| repeated-workbook-decode             | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| sql-select-star-in-query             | low      |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| typeorm-existence-materialization    | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| typeorm-load-then-save               | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| typeorm-transaction-in-loop          | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| typeorm-unused-count                 | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| typeorm-wide-projection              | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| vue-v-for-missing-key                | low      |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| vue-watch-missing-cleanup            | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| orm-cartesian-include                | high     |   0 |   1 |      0 |      2 |        0% |      - | yes | thin       |
| array-repeated-membership            | medium   |   2 |   3 |      0 |      7 |       40% |   100% | yes | thin       |
| dom-layout-thrashing                 | medium   |   1 |   1 |      0 |      2 |       50% |   100% | no  | thin       |
| json-roundtrip-clone                 | low      |   1 |   1 |      0 |      2 |       50% |   100% | yes | thin       |
| node-sync-compression-in-async       | medium   |   1 |   1 |      0 |      2 |       50% |   100% | yes | thin       |
| orm-deep-offset                      | high     |   1 |   1 |      0 |      2 |       50% |   100% | no  | thin       |
| loop-copy-accumulator                | medium   |   3 |   2 |      0 |      8 |       60% |   100% | yes | thin       |
| reduce-copy-accumulator              | medium   |   6 |   3 |      1 |     29 |       67% |    86% | yes | measured   |
| orm-query-in-loop                    | high     |   5 |   2 |      2 |     10 |       71% |    71% | yes | measured   |
| service-query-in-loop                | high     |   3 |   1 |      7 |     14 |       75% |    30% | yes | measured   |
| prisma-query-in-loop                 | high     |   9 |   2 |      1 |     12 |       82% |    90% | yes | measured   |
| array-repeated-find                  | medium   |  26 |   2 |      1 |     41 |       93% |    96% | yes | measured   |
| filter-for-existence                 | low      |  10 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| frontend-barrel-heavy-import         | low      |   3 |   0 |      0 |      3 |      100% |   100% | yes | thin       |
| index-missing-filter                 | high     |  10 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| index-missing-foreign-key            | high     |  10 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| index-missing-order                  | medium   |   1 |   0 |      0 |      1 |      100% |   100% | yes | thin       |
| index-redundant-prefix               | low      |   5 |   0 |      0 |      8 |      100% |   100% | yes | thin       |
| index-unusable-expression            | high     |   5 |   0 |      0 |      5 |      100% |   100% | yes | thin       |
| index-unusable-pattern               | high     |   2 |   0 |      0 |      2 |      100% |   100% | yes | thin       |
| list-query-overfetch                 | medium   |   5 |   0 |      0 |      8 |      100% |   100% | yes | thin       |
| node-sync-crypto-in-async            | high     |   1 |   0 |      0 |      1 |      100% |   100% | yes | thin       |
| node-sync-fs-in-async                | medium   |  12 |   0 |      1 |     44 |      100% |    92% | yes | measured   |
| password-hash-sync-in-async          | high     |   2 |   0 |      0 |      2 |      100% |   100% | yes | thin       |
| prisma-count-for-existence           | medium   |   2 |   0 |      0 |      2 |      100% |   100% | yes | thin       |
| prisma-distinct-in-memory            | medium   |   8 |   0 |      0 |      8 |      100% |   100% | yes | thin       |
| prisma-relation-count-in-list        | medium   |   1 |   0 |      0 |      1 |      100% |   100% | yes | thin       |
| react-fetch-in-effect-no-abort       | low      |   2 |   0 |      0 |      4 |      100% |   100% | yes | thin       |
| serial-awaits-in-literal             | medium   |   9 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| session-memory-store                 | high     |   1 |   0 |      0 |      2 |      100% |   100% | no  | thin       |
| unbounded-list-query                 | high     |   4 |   0 |      0 |      7 |      100% |   100% | yes | thin       |
| await-before-early-exit              | medium   |   0 |   0 |      0 |      1 |         - |      - | yes | thin       |
| dom-unthrottled-scroll-resize        | low      |   0 |   0 |      0 |      6 |         - |      - | yes | thin       |
| node-sync-process-in-async           | high     |   0 |   0 |      0 |     11 |         - |      - | yes | measured   |
| numeric-sort-for-extreme             | low      |   0 |   0 |      0 |      2 |         - |      - | yes | thin       |
| orm-count-materialization            | medium   |   0 |   0 |      0 |      2 |         - |      - | yes | thin       |
| sequential-http-in-loop              | high     |   0 |   0 |      0 |      4 |         - |      - | yes | thin       |
| unbounded-module-cache               | medium   |   0 |   0 |      0 |     11 |         - |      - | no  | measured   |
| whole-payload-in-memory              | medium   |   0 |   0 |      0 |      8 |         - |      - | no  | thin       |

## rel

74 rules: 0 measured, 0 thin, 0 unmeasured, 74 not-scanned

| Rule                                 | Impact   |  TP |  FP | Missed | Labels | Precision | Recall | Fix | Status      |
| ------------------------------------ | -------- | --: | --: | -----: | -----: | --------: | -----: | --- | ----------- |
| api-enum-value-removed               | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| api-removed-field                    | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| api-removed-operation                | critical |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| api-required-input                   | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| api-type-changed                     | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| assignment-in-condition              | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| async-callback-unhandled-rejection   | high     |   0 |   0 |      0 |      7 |         - |      - | yes | not-scanned |
| async-route-unhandled-rejection      | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| browser-not-closed                   | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| check-then-update-race               | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| child-process-without-error-listener | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| crlf-unsafe-line-split               | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| discarded-error-result               | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| drizzle-unfiltered-write             | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| drizzle-write-preflight              | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| error-logged-without-stack           | low      |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| error-rethrown-without-cause         | low      |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| file-handle-not-closed               | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| find-then-create-race                | high     |   0 |   0 |      0 |      2 |         - |      - | no  | not-scanned |
| floating-promise                     | high     |   0 |   0 |      0 |     15 |         - |      - | yes | not-scanned |
| http-call-without-timeout            | high     |   0 |   0 |      0 |     18 |         - |      - | yes | not-scanned |
| interval-not-cleared                 | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| invalid-typeof-comparison            | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| json-parse-unguarded                 | medium   |   0 |   0 |      0 |     10 |         - |      - | yes | not-scanned |
| loop-index-past-length               | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| migration-breaking-drop              | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-breaking-rename            | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-column-type-rewrite        | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-concurrent-in-transaction  | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-constraint-not-valid       | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-constraint-without-index   | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-index-not-concurrent       | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-missing-lock-timeout       | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-mysql-lock-unspecified     | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-mysql-table-copy           | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-not-null-without-default   | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-set-not-null-scan          | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-table-rewrite-command      | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| migration-unparsed                   | low      |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| migration-volatile-default           | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| mongoose-aggregate-uncast-id         | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| nan-comparison                       | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| next-server-env-in-client            | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| parse-failure-resets-file            | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| payment-missing-idempotency-key      | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| pg-transaction-on-pool               | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| pool-without-connection-timeout      | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| prisma-dependent-writes              | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| prisma-read-modify-write             | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| prisma-transaction-client-escape     | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| promise-return-escapes-catch         | high     |   0 |   0 |      0 |     10 |         - |      - | yes | not-scanned |
| query-runner-not-released            | critical |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| react-async-effect-callback          | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| react-effect-sets-state-every-render | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| react-list-missing-key               | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| react-state-mutated-in-place         | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| redis-incr-then-expire               | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| request-number-unvalidated           | medium   |   0 |   0 |      0 |      2 |         - |      - | yes | not-scanned |
| retry-without-backoff                | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| return-in-finally                    | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| return-newline                       | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| sql-insert-truncated-at-semicolon    | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| stream-pipe-unhandled-error          | high     |   0 |   0 |      0 |     10 |         - |      - | yes | not-scanned |
| swallowed-error                      | medium   |   0 |   0 |      0 |     15 |         - |      - | no  | not-scanned |
| switch-not-exhaustive                | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| test-cleanup-after-await             | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| throw-non-error                      | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| typeorm-transaction-client-escape    | critical |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| unbounded-promise-all                | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| uncaught-exception-continues         | high     |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| unguarded-boundary-access            | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| unreachable-code                     | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| upload-without-size-limit            | high     |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| webhook-missing-idempotency-check    | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |

## maint

21 rules: 7 measured, 2 thin, 12 unmeasured

| Rule                          | Impact |  TP |  FP | Missed | Labels | Precision | Recall | Fix | Status     |
| ----------------------------- | ------ | --: | --: | -----: | -----: | --------: | -----: | --- | ---------- |
| data-access-boundary          | medium |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| deprecated-node-api           | medium |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| double-type-assertion         | low    |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| file-placement                | low    |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| focused-test-committed        | medium |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| folder-boundary               | medium |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| query-mutates-state           | medium |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| stray-console                 | low    |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| ts-suppression-without-reason | low    |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| tsconfig-strict-disabled      | medium |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| unused-import                 | low    |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| unused-local-variable         | low    |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| high-branch-complexity        | medium |   8 |   1 |      0 |      9 |       89% |   100% | yes | thin       |
| large-class                   | low    |   9 |   1 |      0 |     10 |       90% |   100% | no  | measured   |
| unused-export                 | low    |   9 |   1 |      0 |     10 |       90% |   100% | yes | measured   |
| duplicate-implementation      | medium |  13 |   1 |      0 |     14 |       93% |   100% | yes | measured   |
| deep-control-flow             | low    |  10 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| dependency-cycle              | high   |   8 |   0 |      0 |      8 |      100% |   100% | yes | thin       |
| large-module                  | low    |   9 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| long-parameter-list           | low    |   9 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| unreferenced-file             | low    |   5 |   0 |      0 |     13 |      100% |   100% | no  | measured   |

## sec

74 rules: 10 measured, 29 thin, 35 unmeasured

| Rule                              | Impact   |  TP |  FP | Missed | Labels | Precision | Recall | Fix | Status     |
| --------------------------------- | -------- | --: | --: | -----: | -----: | --------: | -----: | --- | ---------- |
| angular-bypass-security-trust     | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| bcrypt-low-cost                   | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| client-env-secret-exposed         | critical |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| command-injection                 | critical |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| dependency-known-vulnerability    | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| dockerfile-add-remote-url         | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| dom-xss-sink                      | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| drizzle-scope-unverified          | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| drizzle-sql-raw-dynamic           | critical |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| escape-replace-incomplete         | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| express-cookie-auth-missing-csrf  | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| express-missing-helmet            | low      |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| graphql-batching-unbounded        | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| graphql-introspection-enabled     | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| graphql-query-depth-unbounded     | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| insecure-cipher                   | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| jsx-javascript-url                | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| jwt-none-algorithm                | critical |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| jwt-weak-secret-literal           | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| mass-assignment                   | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| mysql-dynamic-query-text          | critical |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| next-image-any-remote-host        | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| password-hash-in-response         | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| pg-dynamic-query-text             | medium   |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| prisma-scope-unverified           | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| react-dangerously-set-inner-html  | high     |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| reflected-xss-response            | low      |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| regex-from-input                  | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| server-action-missing-auth        | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| ssrf-redirect-bypass              | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| template-injection                | critical |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| upload-client-filename            | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| vm-sandbox-escape                 | critical |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| vue-v-html-unsanitized            | high     |   0 |   0 |      0 |      0 |         - |      - | no  | unmeasured |
| xml-external-entities             | medium   |   0 |   0 |      0 |      0 |         - |      - | yes | unmeasured |
| cors-credentials-any-origin       | high     |   0 |   1 |      0 |      3 |        0% |      - | yes | thin       |
| path-traversal                    | high     |   0 |   1 |      0 |      8 |        0% |      - | yes | thin       |
| postmessage-missing-origin-check  | medium   |   3 |   2 |      0 |      5 |       60% |   100% | yes | thin       |
| cookie-missing-security-flags     | high     |   2 |   1 |      0 |      5 |       67% |   100% | yes | thin       |
| insecure-random-for-secret        | high     |   3 |   1 |      0 |      6 |       75% |   100% | yes | thin       |
| secret-in-url-query               | medium   |   7 |   2 |      0 |     10 |       78% |   100% | no  | measured   |
| open-redirect                     | medium   |   9 |   1 |      0 |     22 |       90% |   100% | yes | measured   |
| auth-route-without-rate-limit     | medium   |   5 |   0 |      0 |      8 |      100% |   100% | no  | thin       |
| code-injection                    | critical |   3 |   0 |      0 |      3 |      100% |   100% | no  | thin       |
| committed-secret                  | critical |   4 |   0 |      0 |     20 |      100% |   100% | no  | measured   |
| cors-origin-regex-unanchored      | medium   |   1 |   0 |      0 |      1 |      100% |   100% | yes | thin       |
| database-error-in-response        | medium   |   1 |   0 |      0 |      1 |      100% |   100% | yes | thin       |
| dockerfile-runs-as-root           | medium   |   7 |   0 |      0 |     13 |      100% |   100% | yes | measured   |
| dockerfile-secret-in-build        | high     |   1 |   0 |      0 |      2 |      100% |   100% | no  | thin       |
| dockerfile-unpinned-base-image    | low      |   1 |   0 |      0 |      1 |      100% |   100% | no  | thin       |
| frontend-storage-secret-token     | medium   |   6 |   0 |      0 |      6 |      100% |   100% | no  | thin       |
| hardcoded-secret                  | critical |   2 |   0 |      1 |     11 |      100% |    67% | no  | measured   |
| jwt-sign-without-expiry           | medium   |   1 |   0 |      0 |      7 |      100% |   100% | yes | thin       |
| jwt-verify-without-algorithms     | high     |   2 |   0 |      0 |      2 |      100% |   100% | yes | thin       |
| nest-validation-without-whitelist | medium   |   3 |   0 |      0 |      3 |      100% |   100% | yes | thin       |
| nosql-operator-injection          | high     |  10 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| plaintext-password-storage        | critical |   3 |   0 |      0 |      3 |      100% |   100% | no  | thin       |
| regex-catastrophic-backtracking   | high     |   1 |   0 |      0 |      3 |      100% |   100% | no  | thin       |
| secret-compared-non-constant-time | medium   |  14 |   0 |      0 |     15 |      100% |   100% | yes | measured   |
| secret-in-log                     | high     |   1 |   0 |      0 |      7 |      100% |   100% | yes | thin       |
| sequelize-dynamic-query-text      | critical |   2 |   0 |      0 |      4 |      100% |   100% | no  | thin       |
| ssrf-request-url                  | high     |   2 |   0 |      0 |      6 |      100% |   100% | no  | thin       |
| storage-object-public-acl         | high     |   1 |   0 |      0 |      1 |      100% |   100% | yes | thin       |
| template-autoescape-disabled      | medium   |   1 |   0 |      0 |      3 |      100% |   100% | yes | thin       |
| tls-verification-disabled         | high     |   3 |   0 |      0 |     10 |      100% |   100% | yes | measured   |
| weak-password-hash                | high     |   5 |   0 |      0 |     10 |      100% |   100% | no  | measured   |
| zip-slip-extraction               | high     |   1 |   0 |      0 |      1 |      100% |   100% | no  | thin       |
| compose-hardcoded-secret          | high     |   0 |   0 |      0 |     14 |         - |      - | no  | measured   |
| error-stack-in-response           | medium   |   0 |   0 |      1 |      3 |         - |     0% | yes | thin       |
| jwt-decode-for-auth               | high     |   0 |   0 |      0 |      1 |         - |      - | yes | thin       |
| knex-raw-dynamic-text             | critical |   0 |   0 |      1 |      4 |         - |     0% | no  | thin       |
| prisma-raw-unsafe-dynamic         | critical |   0 |   0 |      0 |      1 |         - |      - | yes | thin       |
| prototype-pollution               | high     |   0 |   0 |      0 |      1 |         - |      - | no  | thin       |
| typeorm-dynamic-query-text        | critical |   0 |   0 |      0 |      1 |         - |      - | no  | thin       |

## a11y

13 rules: 0 measured, 0 thin, 0 unmeasured, 13 not-scanned

| Rule                            | Impact |  TP |  FP | Missed | Labels | Precision | Recall | Fix | Status      |
| ------------------------------- | ------ | --: | --: | -----: | -----: | --------: | -----: | --- | ----------- |
| a11y-button-missing-type        | medium |   0 |   0 |      0 |      0 |         - |      - | yes | not-scanned |
| a11y-clickable-non-interactive  | high   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-heading-level-skipped      | low    |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-html-missing-lang          | medium |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-iframe-missing-title       | medium |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-img-missing-alt            | high   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-input-missing-autocomplete | low    |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-invalid-aria               | high   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-link-text-not-descriptive  | medium |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-media-autoplay             | medium |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-missing-form-label         | high   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-positive-tabindex          | medium |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
| a11y-viewport-zoom-disabled     | high   |   0 |   0 |      0 |      0 |         - |      - | no  | not-scanned |
