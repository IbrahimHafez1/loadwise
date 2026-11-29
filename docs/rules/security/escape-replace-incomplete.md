---
id: escape-replace-incomplete
title: escape-replace-incomplete
description: "A hand-written string escape replaces only the first match, or escapes a delimiter without escaping backslashes first."
checker: security
group: "Rules"
impact: medium
fixable: manual
---

## What it flags

A `replace` or `replaceAll` call on a string that escapes markup, quote or delimiter characters incompletely:

- `replace` with a one-character string pattern or a regex without the `g` flag, such as `html.replace('<', '&lt;')` or `name.replace('"', '\\"')`. Only the first match is escaped.
- A backslash escape of a delimiter, such as `cell.replaceAll('|', '\\|')` or `s.replace(/"/g, '\\"')`, where the same chain or an earlier statement in the function does not escape backslashes. An input `\|` becomes `\\|`: the backslash is escaped and the `|` is bare again.

The receiver must be a string; a project class with its own `replace` method is not reported.

## How to review or fix

Use `replaceAll` or a regex with the `g` flag. Escape backslashes before the delimiter, for example `text.replaceAll('\\', '\\\\').replaceAll('|', '\\|')`, or use the target format's own escaping function (`JSON.stringify`, an HTML escaper, a parameterized query).

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "escape-replace-incomplete": "off" }
}
```
