---
section: Fixed
---

Mark generated `react-fetch-in-effect-no-abort` cleanup edits as requiring review with cancellation-rejection guidance unless a cancellation-aware failure handler is already present.

A `signal.aborted` check no longer counts as cancellation handling, and a `.then(onFulfilled, onRejected)` rejection callback only counts when `onFulfilled` is absent, because neither covers the abort the generated cleanup triggers.
