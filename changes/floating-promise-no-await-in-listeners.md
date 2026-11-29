---
section: Fixed
---

`floating-promise` no longer offers an `await` fix inside an async callback given to `.on`, `.once`, `.addListener`, `.addEventListener`, `.prependListener` or `.prependOnceListener`. The emitter ignores the callback's promise, so awaiting there still left the rejection unhandled; these findings are now left for a manual `.catch(handler)`.
