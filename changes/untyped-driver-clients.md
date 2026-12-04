---
section: Changed
---

Without `node_modules`, performance checks now recognise `pg`, `ioredis`, `redis`, `knex` and `kysely` clients from their construction in the source (`new Pool()`, `new Redis()`, `createClient()`, `knex(config)`, `new Kysely()`) or a type annotation imported from the driver, so `pg-query-in-loop`, `redis-command-in-loop` and `orm-query-in-loop` still run on a fresh clone, at reduced precision. A same-named local object that no driver import builds is not treated as a client. Installed projects get the same report as before.
