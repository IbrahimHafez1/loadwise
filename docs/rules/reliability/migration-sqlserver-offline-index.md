---
id: migration-sqlserver-offline-index
title: migration-sqlserver-offline-index
description: "A SQL Server rowstore index may be built offline on an existing table."
checker: reliability
group: "Migration safety"
impact: high
fixable: manual
---

## What it flags

Recognized rowstore `CREATE INDEX` statements against existing tables are reported when `ONLINE = OFF` is explicit or no `ONLINE` option is given. The checker recognizes a new table by an earlier literal `CREATE TABLE` of the same name in the same migration. Computed SQL, rebuilds, special index types, and other unsupported statement forms are skipped.

## How to review

Check the edition, version, index type, database defaults, and deployment plan. SQL Server can override the online default through database-scoped settings, and online builds can still acquire locks. The checker never rewrites the statement. [SQL Server online index guidance](https://learn.microsoft.com/sql/relational-databases/indexes/guidelines-for-online-index-operations)

Pass `--ignore migration-sqlserver-offline-index` to omit the rule.
