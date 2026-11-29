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

A `try` that reads a file with `fs.readFileSync`, `fs.promises.readFile` or `readFile` from `node:fs/promises` and parses it with `JSON.parse`, the `yaml`, `js-yaml`, `json5` or TOML parsers, or fs-extra's `readJson`, whose `catch` swallows every error and returns or assigns a default value, when the same path is written afterwards. A `.catch(() => ({}))` on a promise chain that reads and parses the file counts too. The write can be `writeFile`, `writeFileSync`, `createWriteStream`, a rename or copy onto the path, fs-extra's write helpers, `write-file-atomic`, or a function in the project that passes its parameter to one of them. It counts when it follows the fallback in the same function, writes state the module keeps, or runs in code that calls the reading function (or, for an exported reader, in another export of the module). The path matches by binding, static string or property of the same binding (`this.file` within a class), and a parameter of the reading function stands for the arguments it is called with in the same file.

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
