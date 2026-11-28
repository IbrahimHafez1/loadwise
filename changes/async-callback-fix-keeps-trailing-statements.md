---
section: Fixed
---

The `async-callback-unhandled-rejection` fix wraps the callback only through its last statement that awaits, so statements after it still run when the awaited work fails. A `process.on('SIGINT', async () => { await closeBrowser(); exit(130); })` handler now still exits when `closeBrowser()` rejects. When a later statement reads a variable declared in the wrapped part, the finding is left for a manual fix.
