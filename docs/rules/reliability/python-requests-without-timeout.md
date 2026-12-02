---
id: python-requests-without-timeout
title: python-requests-without-timeout
description: "A direct Python requests call has no visible timeout or streaming policy."
checker: reliability
group: "Source rules"
impact: low
fixable: manual
---

## What it flags

The requests package has no default timeout on direct calls. Review the caller's request and retry policy before choosing a timeout. Calls with explicit timeout or streaming options, dynamic keyword arguments, and customized session receivers stay outside this advisory.

Run `loadwise rel polyglot <paths...> --include-contextual` to include this advisory.
