---
section: Security
---

`angular-ngfor-missing-trackby` reads a component's `templateUrl` only when the file stays inside the component's project (the nearest `package.json` folder), also after resolving links. A `../` path or a symlink or junction leading out of the project is treated like a missing template instead of being read.
