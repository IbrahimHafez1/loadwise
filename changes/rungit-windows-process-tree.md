---
section: Fixed
---

On Windows, git commands that time out or overflow their output limit no longer leave the real git process running after the `git.exe` wrapper is stopped, so the repository folder is not held open.
