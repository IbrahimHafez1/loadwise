---
id: parse-failure-resets-file
title: parse-failure-resets-file
description: "A file that fails to parse is replaced by a default value, and the same path is written afterwards, so its contents are lost."
checker: reliability
group: "Source rules"
impact: high
fixable: manual
---

## What it flags

A `try` that reads a file with `fs.readFileSync`, `fs.promises.readFile` or `readFile` from `node:fs/promises` and parses it with `JSON.parse`, the `yaml`, `js-yaml`, `json5` or TOML parsers, or fs-extra's `readJson`, whose `catch` swallows every error and returns or assigns a default value, when the same path is written afterwards. A promise chain counts when it passes the file's contents directly to a parser before `.catch(() => ({}))`. The write can be `writeFile`, `writeFileSync`, `createWriteStream`, a rename or copy onto the path, fs-extra's write helpers, `write-file-atomic`, or a function in the project that passes its parameter to one of them.

The rule looks for writes after the fallback in the same function, writes of state the module keeps, or a reader call that runs before a write or as one of its arguments. If an exported reader has no calls in the file, the rule also considers a writer exported from the same module. The path matches by static string, stable binding or readonly property such as `this.file`. A reader parameter can stand for an argument when there is one call site in the file. The rule recognizes file contents passed directly to a parser or held in a `const` before parsing.

A file that does not parse (a typo from a hand edit, a write cut short by a crash) then comes back as the default, and the next save replaces the user's recoverable data with it. Imports under another name, `require('fs')` and namespace imports are followed; a local `JSON` or `readFileSync` is not the real one.

Not reported: a catch that rethrows, exits, inspects the error (an `ENOENT` code check or an `instanceof SyntaxError` split), returns nothing or `null`, or renames or copies the broken file aside; a path or function named for a cache or temporary file; a write guarded by a flag the catch sets; a write that keeps existing contents (`flag: 'wx'` or `'a'`); a write in a named function nothing calls. Contextual only: resetting a file that holds only state the program can rebuild is often intended.

## How to review or fix

Fall back to the default only when the error code is `ENOENT`, and rethrow or report a file that does not parse. If the program must continue, keep the broken file (rename it aside) or skip the write until the file parses.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "parse-failure-resets-file": "off" }
}
```
