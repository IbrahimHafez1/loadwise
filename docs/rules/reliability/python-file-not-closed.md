---
id: python-file-not-closed
title: python-file-not-closed
description: "A Python function returns the contents of a locally opened file without closing its handle."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

A locally opened handle must be closed after reading. The rule checks a direct call to the built-in open followed by returning the file contents with read or readlines. Returning the handle itself conveys ownership to the caller. Handles assigned to a global or nonlocal binding remain reachable outside the function.
