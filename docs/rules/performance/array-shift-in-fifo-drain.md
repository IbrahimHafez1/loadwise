---
id: array-shift-in-fifo-drain
title: array-shift-in-fifo-drain
description: "A FIFO drain repeatedly removes the first array element."
checker: performance
group: "Source checks"
impact: low
fixable: manual
---

## What it flags

A while loop calls `shift()` on the array whose length controls the loop. Moving the remaining indexed elements after each front removal can be expensive for large arrays. The finding appears with `--include-contextual`.

## How to review or fix

Measure representative queue sizes in your runtime. An alternate queue or head index can change what aliases observe and how long removed values stay reachable.
