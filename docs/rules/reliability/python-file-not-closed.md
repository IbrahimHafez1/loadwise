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

A locally opened handle must be closed after reading. The rule checks a direct local open followed by returning the file contents with read or readlines. Returning the handle itself conveys ownership to the caller and does not trigger this diagnostic.
