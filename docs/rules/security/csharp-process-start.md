---
id: csharp-process-start
title: csharp-process-start
description: "Process.Start launches an external process and risks command injection with untrusted arguments."
checker: security
group: "Polyglot source checks"
impact: medium
fixable: manual
---

## What it flags

`Process.Start` launches an external process through a shell or with arguments or an executable that the checker cannot verify. The rule reviews both qualified and unqualified calls and skips a locally declared `Process` class in scope. An inline `ProcessStartInfo` with a literal non-shell executable, literal `ArgumentList` and `UseShellExecute = false` stays quiet.

## How to review or fix

Validate inputs and use `ProcessStartInfo` with `ArgumentList`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "csharp-process-start": "off" }
}
```
