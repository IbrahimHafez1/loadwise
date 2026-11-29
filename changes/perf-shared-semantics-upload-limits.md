---
section: Fixed
---

Performance rule `upload-without-size-limit` resolves multer and the Nest file interceptors through their imports, so aliases (`import { FileInterceptor as Upload }`), namespace members, parenthesized callees and CommonJS `require` bindings are checked. The last write of `limits` and `fileSize` decides, so a spread written before an explicit `limits` no longer hides the finding while one written after it still does, and static computed keys are read. A `limits` or `fileSize` set to `undefined`, `null`, `false` or `''` now counts as missing; `fileSize: 0` is still a limit.
