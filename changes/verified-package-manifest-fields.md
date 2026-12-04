---
section: Changed
---

`unguarded-boundary-access` still trusts a project parsing its own `package.json`, and now checks the fields it reads when the path is relative to the source file (`import.meta.url`, `__dirname` or `__filename`) and read with Node's `fs`: a field missing from that file on disk, or read after the parsed object was changed or passed elsewhere, is reported where earlier versions stayed silent. Other `package.json` reads, such as `readFileSync('package.json')`, stay exempt, and the result does not depend on Git. `JSON.parse` of text that only mentions `package.json` without reading it is now reported.
