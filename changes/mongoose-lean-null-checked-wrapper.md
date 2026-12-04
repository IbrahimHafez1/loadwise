---
section: Fixed
---

`mongoose-missing-lean` again reports calls to a repository wrapper that builds a Mongoose query in a variable, awaits it, null-checks the document and only calls `toObject()` on it, as in `if (!data) return null; return data.toObject();`. A wrapper that saves or otherwise uses the document is still not reported.
