---
section: Fixed
---

`rel migrations` checks a project that lists a Postgres or MySQL driver next to a SQLite driver (such as `pg` with `sqlite3` for local development) as Postgres or MySQL, as v0.8.0 did, instead of stopping with exit code 2. A stderr note names the chosen dialect; pass `--dialect sqlite` to check the migrations as SQLite.
