---
id: go-http-call-without-deadline
title: go-http-call-without-deadline
description: "A Go HTTP handler calls net/http without a local request timeout or deadline."
checker: reliability
group: "Source rules"
impact: low
fixable: manual
---

## What it flags

A direct net/http Get, Post or PostForm call in a function with a standard HTTP request parameter does not inherit cancellation from that inbound request. The report is advisory because the caller or transport can impose its own time limits. Review the timeout and cancellation policy before changing it.

Run `loadwise rel polyglot <paths...> --include-contextual` to include this advisory.
