---
section: Changed
---

Editor security diagnostics for TypeScript and JavaScript sources come from the incremental watcher, which already keeps the project's program for performance, reliability and accessibility, instead of a full `loadwise sec` type-check after every save. The separate security run now checks only secrets, Dockerfiles, workflows and other project files. Findings match a full `loadwise sec` run, and an edit to one file refreshes taint findings in the files it reaches.
