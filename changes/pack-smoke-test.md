---
section: Changed
---

Contributors can run `npm run pack:smoke`, which packs the package, installs the tarball into a fresh project and runs the installed CLI (all five checkers, the polyglot rules) and the plugin hook. CI runs it on Ubuntu and Windows when packaging inputs change and on every push to main, and the release workflow runs it before staging a publish.
