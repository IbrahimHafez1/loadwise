---
section: Changed
---

- The release workflow tests and stages the same npm tarball, with npm publishing credentials scoped to the staging job.
- Maintainers can resume GitHub release finalization after npm approval by providing the release tag and original workflow run. The workflow verifies the approved package and the tagged commit before using the original editor artifacts.
