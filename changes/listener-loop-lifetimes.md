---
section: Fixed
---

The performance checker recognizes a fresh Node.js socket allocated for each loop iteration and deliberate bulk registrations in a listener registry, clearing false `node-event-listener-leak` warnings for these patterns.
