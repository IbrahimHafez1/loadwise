---
id: crlf-unsafe-line-split
title: crlf-unsafe-line-split
description: "Splitting file text on a bare newline leaves carriage returns on CRLF lines and can change exact comparisons."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

Text read with `fs.readFileSync`, `fs.promises.readFile` or `readFile` from `node:fs/promises` (with a known text encoding or a buffer `.toString()` that decodes text) is split on a literal `'\n'`, and a resulting line is then compared exactly: `===` or `!==` against a non-empty string, a `switch` case, `endsWith` without an explicit end position, a regex with a nonempty literal suffix and an end anchor, or `lines.indexOf`, `lines.includes` or `lines.lastIndexOf` with a string. In a file checked out with CRLF line endings terminated lines keep a trailing `\r`, which can change the result of the comparison. Imports under another name, `require('fs')`, namespace imports, constants holding the separator or the literal, and lines passed to functions in the same file are followed. Return values are followed for functions with a single direct call site. Reassigned loop variables are skipped. Splits on `/\r?\n/`, text normalized first, lines trimmed before the comparison, `startsWith` checks and code that mentions `\r` near the split are not reported. Contextual only: LF-only files compare as intended.

## How to review or fix

Split on `/\r?\n/`, or normalize the text with `.replaceAll('\r\n', '\n')` before splitting.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "crlf-unsafe-line-split": "off" }
}
```
