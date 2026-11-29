---
section: Fixed
---

`angular-bypass-security-trust` reads bracket calls with a literal method name like dot calls: `this.sanitizer['bypassSecurityTrustHtml'](value)`.
