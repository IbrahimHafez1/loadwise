---
id: nosql-operator-injection
title: nosql-operator-injection
description: "Request data can introduce query operators into a NoSQL filter."
checker: security
group: "Rules"
impact: high
fixable: inline
---

## What it flags

Request data that can arrive as an object is a Mongoose or MongoDB filter, a filter value or a `$where` expression. Contextual when applicable Express sanitizer registration is visible.

A filter value can be cleared by a completed Joi or Zod string validation immediately before the query. The check must validate the original constant binding in a literal input object against a plain string field and stop execution on failure. Unchecked validation results and request-derived strings used in `$where` remain reportable.

## How to review or fix

Fix: wrap the value in `$eq`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "nosql-operator-injection": "off" }
}
```
