---
id: a11y-html-invalid-lang
title: a11y-html-invalid-lang
description: "The html element has a malformed static language tag."
checker: accessibility
group: "Rules"
impact: medium
fixable: manual
related: [a11y-html-missing-lang]
---

## What it flags

A nonempty static `<html lang="...">` value with malformed [BCP 47 syntax](https://www.rfc-editor.org/rfc/rfc5646.html#section-2.1). Private-use and grandfathered tags are accepted.

## How to review or fix

Set the language tag for the actual page content, for example `lang="en-US"`.
