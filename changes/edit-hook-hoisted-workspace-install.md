---
section: Fixed
---

The after-edit hook checks edits in a workspace package that has its own `package.json` when Loadwise is installed at the workspace or git root, instead of exiting silently. It never uses an install above that root.
