---
section: Added
---

Security rule `xpath-injection` (CWE-643) flags request data concatenated into the expression text of the `xpath` package (`select`, `select1`, `evaluate`, `parse`), such as `xpath.select("//user[name='" + req.query.name + "']", doc)` over an `@xmldom/xmldom` document. Values passed as XPath variables stay quiet. No fix: a human decides.
