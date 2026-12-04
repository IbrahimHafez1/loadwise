---
section: Added
---

Review synchronous waits on known C# Task parameters inside async methods. Reading `.Result` after an earlier `await Task.WhenAll(...)` that lists the task in the same block is not reported.
