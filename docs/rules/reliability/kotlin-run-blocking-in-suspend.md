---
id: kotlin-run-blocking-in-suspend
title: kotlin-run-blocking-in-suspend
description: "A direct coroutine runBlocking call blocks the thread of a suspend function."
checker: reliability
group: "Source rules"
impact: low
fixable: manual
---

## What it flags

The optional Kotlin reliability checker recognizes direct `kotlinx.coroutines.runBlocking` calls in a suspend function. It checks imported names and aliases in top-level functions without extension receivers, where an implicit receiver cannot shadow the import. Review whether the blocking bridge can be replaced while preserving its cancellation, coroutine scope and completion behavior. Loadwise also scans Kotlin scripts with the `.kts` extension.
