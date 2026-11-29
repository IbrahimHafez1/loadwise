---
section: Fixed
---

- `http-call-without-timeout` reads asserted options, static computed keys, and literal spreads. It recognizes ambient `fetch` declarations and looks for an effective Axios default timeout assignment.
- `switch-not-exhaustive` recognizes wrapped assignment targets and reads or writes in immediately invoked functions. The native engine now classifies plain statements the same way as the bundled engine.
