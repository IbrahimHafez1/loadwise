---
section: Changed
---

The GitHub Action caches its built runtime with `actions/cache`, keyed by the Action's files and lock file, runner OS and architecture, and Node version. A later job reuses it only after verifying every file against the build's manifest and otherwise installs from scratch. Pull requests from forks never save the cache, and the cache staging directory is removed after each run.
