---
id: java-shared-date-format
title: java-shared-date-format
description: "A shared Java SimpleDateFormat is used without visible synchronization."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

An unsynchronized call to a static `java.text.SimpleDateFormat` field. If the method runs concurrently, each call can mutate the formatter while another call uses it. [Java API documentation](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/text/SimpleDateFormat.html)

## How to review or fix

Check how the formatter is shared. Synchronize access or give each thread its own instance. Before moving to `DateTimeFormatter`, verify that the pattern and time zone semantics match.
