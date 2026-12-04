---
section: Fixed
---

Very large single `tsconfig.json` projects, such as one config that lists tens of thousands of files, no longer run out of memory in `loadwise sec` and the other source checkers. When a config holds more than about 24 MB of source, its files are analysed in several programs grouped by package, and each program is released before the next. Cross-file findings between batches can be missing, so the run prints a note and lists the config in `batchedConfigs` of `--json` output and in a SARIF notification. The note does not change the exit code. Smaller projects are analysed as before.
