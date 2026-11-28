---
id: crlf-unsafe-line-split
title: crlf-unsafe-line-split
description: "File text is split on a bare newline, so with CRLF line endings each line keeps a carriage return and an exact line comparison never matches."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

Text read with `fs.readFileSync`, `fs.promises.readFile` or `readFile` from `node:fs/promises` (with an encoding or `.toString()`) is split on a literal `'\n'`, and a resulting line is then compared exactly: `===` or `!==` against a non-empty string, a `switch` case, `endsWith`, a regex ending in `$` without the `m` or `s` flag, or `lines.indexOf`, `lines.includes` or `lines.lastIndexOf` with a string. In a file checked out with CRLF line endings every line keeps a trailing `\r`, so the comparison never matches and the code silently takes its not-found path. Imports under another name, `require('fs')`, namespace imports, constants holding the separator or the literal, and lines passed to functions in the same file are followed. Splits on `/\r?\n/`, text normalized first, lines trimmed before the comparison, `startsWith` checks and code that mentions `\r` near the split are not reported. Contextual only: LF-only files compare as intended.

## How to review or fix

Split on `/\r?\n/`, or normalize the text with `.replaceAll('\r\n', '\n')` before splitting.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "crlf-unsafe-line-split": "off" }
}
```
