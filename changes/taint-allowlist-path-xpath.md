---
section: Fixed
---

Path traversal and XPath injection no longer report a value that an allowlist check already closed: a regex `.test(...)` guard followed by an early return or throw, or a Joi `.pattern(...)` validation. For path sinks the pattern must be unable to match `/`, `\`, NUL or a lone `.` or `..`, and for XPath sinks it must be unable to match quotes, brackets, parentheses or operators, so a class that allows spaces now counts.
