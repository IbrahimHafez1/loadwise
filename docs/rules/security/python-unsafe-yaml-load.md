---
id: python-unsafe-yaml-load
title: python-unsafe-yaml-load
description: "yaml.load or yaml.load_all without SafeLoader can construct arbitrary Python objects."
checker: security
group: "Polyglot source checks"
impact: high
fixable: manual
---

## What it flags

`yaml.load` or `yaml.load_all` without `SafeLoader` can construct arbitrary objects, and so can `yaml.unsafe_load` and `yaml.unsafe_load_all`. A `yaml.load` or `yaml.load_all` call that passes `SafeLoader` or `CSafeLoader` as its loader, by keyword or positionally, is not reported. `FullLoader` and `yaml.Loader` are still reported. The check is syntactic: only the names `SafeLoader` and `CSafeLoader` are recognized, so a safe loader imported under another name (for example `SafeLoader as SL`) is still reported, and a conditional such as `Loader=yaml.Loader if flag else yaml.SafeLoader` is not reported because it contains `SafeLoader`.

## How to review or fix

Use `yaml.safe_load`, or `yaml.safe_load_all` for multi-document streams. You can also pass `Loader=yaml.SafeLoader`.

## Configuration

Set the rule to `"off"` in `loadwise.config.json` to drop its findings:

```json
{
  "rules": { "python-unsafe-yaml-load": "off" }
}
```
