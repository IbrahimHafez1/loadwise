---
section: Fixed
---

- Reliability rule `async-callback-unhandled-rejection` follows local helpers that already catch promise failures, including private function-valued class fields. Recovery paths with diagnostics are contextual and no longer offer a redundant callback wrapper.
- The promise-return rule preserves a downstream retry or fallback when adding an await would send the rejection to a recovering local catch.
