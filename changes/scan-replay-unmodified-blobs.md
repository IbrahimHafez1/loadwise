---
section: Changed
---

Identify unmodified tracked text files by their Git blob id when validating the scan cache, so replaying an unchanged scan no longer rereads them. Modified, untracked, config and flagged entries are still read.
