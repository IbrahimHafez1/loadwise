---
section: Fixed
---

Suppress `json-roundtrip-clone` fixes when `structuredClone` is shadowed, support static bracket `JSON['parse']`/`JSON['stringify']` calls, and support two-step `JSON.stringify` + `JSON.parse` when the intermediate binding has no other uses or intervening effects.
