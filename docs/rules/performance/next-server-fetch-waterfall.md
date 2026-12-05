---
id: next-server-fetch-waterfall
title: next-server-fetch-waterfall
description: "A Next.js Server Component page awaits independent GET requests in sequence."
checker: performance
group: "Async work and sorting"
impact: medium
fixable: manual
---

## What it flags

A Next.js App Router server page awaits two consecutive built-in `fetch` GET calls to distinct absolute URLs (a string or template starting with `http://` or `https://`, or a template starting with a substitution such as `${base}`) that do not read a value computed earlier in the page. The second request starts only after the first completes. Reading the first response's body in between, as in `const body = await response.json()`, does not make the second request dependent. The finding appears with `--include-contextual`.

## How to review or fix

Check that the requests may start together. Preserve required authorization, ordering, abort behavior and error handling. See the [Next.js guide to parallel data fetching](https://nextjs.org/docs/app/getting-started/fetching-data#parallel-data-fetching).
