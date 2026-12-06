---
section: Changed
---

The test guard now also rejects a fixed sleep of 20 ms or more outside a polling loop or `until`, with a per-file upper-bound allowlist for the waits that remain, and a weekly `stress` workflow runs the test shards on Linux, Windows and macOS under full CPU load and reports failing tests in one issue.
