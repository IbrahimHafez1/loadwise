# Per-row ORM operation replay

The focused replay analyzed the exact pinned caller files from the corpus manifest with the TypeScript checker. The application dependencies were absent and no application code or query was executed. Counts apply to the labelled line.

| Repository and pinned revision                       | Labelled line                                 | Default findings before | Default findings after |
| ---------------------------------------------------- | --------------------------------------------- | ----------------------: | ---------------------: |
| Directus `db8d476e87e74056c69d681671d875c2bc11e1a3`  | `utils.ts:76`                                 |                       0 |                      1 |
| Infisical `2fabb64cc788056ec049dfa502feac863d970cf7` | `pki-sync-certificate-map-fns.ts:89`          |                       0 |                      0 |
| Strapi `d42ae3fd836a35e23b42a8b0a32cb3c19fdd20a2`    | `clean-component-join-table.ts:192`           |                       0 |                      1 |
| Twenty `bfd5b16535e7d826351c52e498c6549328ac2268`    | `calendar-channel-sync-status.service.ts:369` |                       1 |                      1 |

Directus awaits a callable Knex builder with an update followed by the row filter. Strapi's database class declares its connection as Knex, and the caller awaits one filtered read per entry. Twenty's update to the rule predates this change. The existing TypeORM source fallback already identifies the declared repository.

Infisical's caller receives a picked method from the return type of a project-local factory. The factory delegates to a second, explicitly annotated factory. Its current implementation does issue a Knex read, but the picked method's signature alone does not establish that implementation. The replay leaves that site open. Tests cover in-memory lookalikes, lazy builders and existing bulk operations. The saved full-corpus score was kept as the historical record.
