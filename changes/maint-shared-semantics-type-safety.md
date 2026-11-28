---
section: Fixed
---

Maintainability rule `focused-test-committed` sees through parentheses and type or non-null assertions around a runner (`(it).only(...)`, `(test as any).only(...)`, `it!.only(...)`), reads bracket runner modifiers and `each` (`test['concurrent'].only(...)`, `it['each'](cases).only(...)`), and reads a parenthesized or asserted computed key (`it[('only')](...)`, `describe['only' as const](...)`).
