---
section: Changed
---

CI fails a commit that changes the package version while changelog fragments are still unfolded, on pull requests, in the merge queue and on main, so a fragment merged after the release fold is caught before the tag.
