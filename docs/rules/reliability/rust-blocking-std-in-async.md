---
id: rust-blocking-std-in-async
title: rust-blocking-std-in-async
description: "An async Rust function directly executes a synchronous standard-library call."
checker: reliability
group: "Source rules"
impact: medium
fixable: manual
---

## What it flags

A direct std::thread::sleep or std::fs::read in an async function can block an executor thread. The check skips synchronous functions and nested closures, including closures handed to a blocking worker. Use the async equivalent or move synchronous work to a blocking worker supplied by the application.
