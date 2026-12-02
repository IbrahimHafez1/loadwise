---
section: Fixed
---

Compute file-level Jest detection at most once per analyzed test file in `test-cleanup-after-await` rather than re-walking the AST for every in-test `afterEach` registration.
