---
section: Changed
---

The `pool-without-connection-timeout` message now asks for a timeout that fits the caller's connection acquisition budget instead of suggesting a few seconds, so snapshots or scripts that compare finding messages can change.
