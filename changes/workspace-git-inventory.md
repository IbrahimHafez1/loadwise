---
section: Changed
---

Configless workspace discovery shares one Git listing per repository, retaining package exclusions, ignore rules and linked worktree boundaries. An initialized submodule or embedded repository (a folder with its own `.git`) is listed from its own repository, not from the enclosing one. A nested `tsconfig.json` or `jsconfig.json` still counts when Git ignores it. A folder that Git records with different casing or Unicode normalization is listed on its own.
