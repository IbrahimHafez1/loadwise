---
id: csharp-binaryformatter-request-deserialization
title: csharp-binaryformatter-request-deserialization
description: "Legacy BinaryFormatter.Deserialize consumes an ASP.NET Core request stream."
checker: security
group: "Rules"
impact: high
fixable: manual
---

## What it flags

Matches an imported BinaryFormatter constructed immediately before deserializing the Body of a typed ASP.NET Core HttpRequest parameter. A local fixture stream and unrelated formatter types stay quiet.

The finding is contextual because .NET 9 and newer ship a throwing in-box implementation, while a compatibility package can provide a working legacy implementation. Review the deployed framework and package configuration before assessing reachability. No automatic replacement is offered. [.NET migration guide](https://learn.microsoft.com/en-us/dotnet/standard/serialization/binaryformatter-migration-guide/)

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{ "rules": { "csharp-binaryformatter-request-deserialization": "off" } }
```
