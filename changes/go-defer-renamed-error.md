---
section: Fixed
---

Match any non-underscore error binding in `go-defer-before-error-check` so `defer resp.Body.Close()` and `defer rows.Close()` are reported even when the error variable is not literally named `err`.
