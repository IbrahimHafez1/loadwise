---
id: python-sqlite-unbound-value
title: python-sqlite-unbound-value
description: "A Python sqlite3 query inserts a value into SQL text instead of binding it."
checker: security
group: "Polyglot source checks"
impact: medium
fixable: manual
---

## What it flags

A call inside a Python function body passes an f-string with a variable in a direct SQL value position to a locally identified `sqlite3` connection or cursor. The rule covers simple WHERE equalities, UPDATE assignments, and the first value of an INSERT row when the surrounding template makes the position clear. This finding identifies query composition for review. It does not establish where the value originated.

## How to review or fix

Pass a SQL placeholder and bind the value separately. [Python sqlite3 parameter binding](https://docs.python.org/3/library/sqlite3.html#how-to-use-placeholders-to-bind-values-in-sql-queries)
